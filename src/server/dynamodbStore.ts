import fs from 'fs';
import path from 'path';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  PutCommand,
  UpdateCommand,
  TransactWriteCommand,
} from '@aws-sdk/lib-dynamodb';
import type { DynamoRecordBase } from '../types/reliefroute.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'reliefroute-dynamodb.json');

export interface TransactOperation {
  type: 'put' | 'update' | 'delete';
  item?: DynamoRecordBase;
  PK?: string;
  SK?: string;
  conditionMustNotExist?: boolean;
  expectedVersion?: number;
  updater?: (existing: DynamoRecordBase) => DynamoRecordBase;
}

/**
 * Dual-mode DynamoDB Single-Table Store.
 *
 * Uses strict PK/SK and GSI1/GSI2 single-table keys with conditional writes
 * and atomic rollback transactions locally, and optionally mirrors/executes
 * against Amazon DynamoDB when AWS_REGION + AWS_DYNAMODB_TABLE are configured.
 */
class DynamoSingleTableStore {
  private items: Map<string, DynamoRecordBase> = new Map();
  private awsDocClient: DynamoDBDocumentClient | null = null;
  private awsTableName: string | null = null;
  private initialized = false;

  private compositeKey(PK: string, SK: string): string {
    return `${PK}::${SK}`;
  }

  public init(): void {
    if (this.initialized) return;
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(DATA_FILE)) {
      try {
        const raw = fs.readFileSync(DATA_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as DynamoRecordBase[];
        for (const item of parsed) {
          this.items.set(this.compositeKey(item.PK, item.SK), item);
        }
      } catch {
        this.items.clear();
      }
    }

    if (
      process.env.AWS_REGION &&
      process.env.AWS_DYNAMODB_TABLE &&
      process.env.AWS_ACCESS_KEY_ID &&
      process.env.AWS_SECRET_ACCESS_KEY
    ) {
      const client = new DynamoDBClient({ region: process.env.AWS_REGION });
      this.awsDocClient = DynamoDBDocumentClient.from(client);
      this.awsTableName = process.env.AWS_DYNAMODB_TABLE;
    }

    this.initialized = true;
  }

  public isAwsLiveEnabled(): boolean {
    return Boolean(this.awsDocClient && this.awsTableName);
  }

  private persist(): void {
    const tmpFile = `${DATA_FILE}.tmp`;
    const allItems = Array.from(this.items.values());
    fs.writeFileSync(tmpFile, JSON.stringify(allItems, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DATA_FILE);
  }

  public count(): number {
    this.init();
    return this.items.size;
  }

  public getItem<T extends DynamoRecordBase>(PK: string, SK: string): T | null {
    this.init();
    const found = this.items.get(this.compositeKey(PK, SK));
    return found ? (structuredClone(found) as T) : null;
  }

  public queryByEntityType<T extends DynamoRecordBase>(entityType: string): T[] {
    this.init();
    const results: T[] = [];
    for (const item of this.items.values()) {
      if (item.entityType === entityType) {
        results.push(structuredClone(item) as T);
      }
    }
    return results;
  }

  public queryByPKPrefix<T extends DynamoRecordBase>(pkPrefix: string, skEquals?: string): T[] {
    this.init();
    const results: T[] = [];
    for (const item of this.items.values()) {
      if (item.PK.startsWith(pkPrefix) && (!skEquals || item.SK === skEquals)) {
        results.push(structuredClone(item) as T);
      }
    }
    return results;
  }

  public queryByGSI1<T extends DynamoRecordBase>(gsi1PK: string, gsi1SKPrefix?: string): T[] {
    this.init();
    const results: T[] = [];
    for (const item of this.items.values()) {
      if (
        item.GSI1PK === gsi1PK &&
        (!gsi1SKPrefix || (item.GSI1SK && item.GSI1SK.startsWith(gsi1SKPrefix)))
      ) {
        results.push(structuredClone(item) as T);
      }
    }
    return results;
  }

  public queryByGSI2<T extends DynamoRecordBase>(gsi2PK: string, gsi2SKPrefix?: string): T[] {
    this.init();
    const results: T[] = [];
    for (const item of this.items.values()) {
      if (
        item.GSI2PK === gsi2PK &&
        (!gsi2SKPrefix || (item.GSI2SK && item.GSI2SK.startsWith(gsi2SKPrefix)))
      ) {
        results.push(structuredClone(item) as T);
      }
    }
    return results;
  }

  public async putItem<T extends DynamoRecordBase>(
    item: T,
    options?: { conditionMustNotExist?: boolean }
  ): Promise<T> {
    this.init();
    const key = this.compositeKey(item.PK, item.SK);
    if (options?.conditionMustNotExist && this.items.has(key)) {
      throw new Error(`ConditionalCheckFailedException: Item ${key} already exists`);
    }
    const copy = structuredClone(item);
    this.items.set(key, copy);
    this.persist();

    if (this.awsDocClient && this.awsTableName) {
      await this.awsDocClient.send(
        new PutCommand({
          TableName: this.awsTableName,
          Item: copy,
          ...(options?.conditionMustNotExist ? { ConditionExpression: 'attribute_not_exists(PK)' } : {}),
        })
      );
    }

    return structuredClone(copy);
  }

  public async updateItem<T extends DynamoRecordBase>(
    PK: string,
    SK: string,
    expectedVersion: number,
    updater: (existing: T) => T
  ): Promise<T> {
    this.init();
    const key = this.compositeKey(PK, SK);
    const current = this.items.get(key);
    if (!current) {
      throw new Error(`ItemNotFoundException: ${key}`);
    }
    if (current.version !== expectedVersion) {
      throw new Error(
        `ConditionalCheckFailedException: Version conflict on ${key} (expected ${expectedVersion}, actual ${current.version})`
      );
    }
    const next = structuredClone(updater(structuredClone(current) as T));
    next.version = current.version + 1;
    next.updatedAt = new Date().toISOString();
    this.items.set(key, next);
    this.persist();

    if (this.awsDocClient && this.awsTableName) {
      await this.awsDocClient.send(
        new UpdateCommand({
          TableName: this.awsTableName,
          Key: { PK, SK },
          UpdateExpression: 'SET #v = :newV, updatedAt = :updatedAt',
          ConditionExpression: '#v = :expectedV',
          ExpressionAttributeNames: { '#v': 'version' },
          ExpressionAttributeValues: {
            ':expectedV': expectedVersion,
            ':newV': next.version,
            ':updatedAt': next.updatedAt,
          },
        })
      );
    }

    return structuredClone(next);
  }

  /**
   * Executes multiple DynamoDB operations atomically. If any conditional check
   * or validation fails, all changes are rolled back cleanly.
   */
  public async transactWrite(operations: TransactOperation[]): Promise<void> {
    this.init();
    const snapshot = new Map<string, DynamoRecordBase>();
    for (const [k, v] of this.items.entries()) {
      snapshot.set(k, structuredClone(v));
    }

    try {
      for (const op of operations) {
        if (op.type === 'put') {
          if (!op.item) throw new Error('TransactWrite missing item for put');
          const key = this.compositeKey(op.item.PK, op.item.SK);
          if (op.conditionMustNotExist && this.items.has(key)) {
            throw new Error(`TransactionCanceledException: ConditionalCheckFailed on ${key}`);
          }
          this.items.set(key, structuredClone(op.item));
        } else if (op.type === 'update') {
          if (!op.PK || !op.SK || !op.updater) {
            throw new Error('TransactWrite missing PK/SK/updater for update');
          }
          const key = this.compositeKey(op.PK, op.SK);
          const current = this.items.get(key);
          if (!current) {
            throw new Error(`TransactionCanceledException: Item ${key} not found`);
          }
          if (op.expectedVersion !== undefined && current.version !== op.expectedVersion) {
            throw new Error(`TransactionCanceledException: Version conflict on ${key}`);
          }
          const updated = structuredClone(op.updater(structuredClone(current)));
          updated.version = current.version + 1;
          updated.updatedAt = new Date().toISOString();
          this.items.set(key, updated);
        } else if (op.type === 'delete') {
          if (!op.PK || !op.SK) throw new Error('TransactWrite missing PK/SK for delete');
          this.items.delete(this.compositeKey(op.PK, op.SK));
        }
      }
      this.persist();

      if (this.awsDocClient && this.awsTableName) {
        const transactItems = operations
          .filter((op) => op.type === 'put' && op.item)
          .map((op) => ({
            Put: {
              TableName: this.awsTableName!,
              Item: op.item!,
              ...(op.conditionMustNotExist ? { ConditionExpression: 'attribute_not_exists(PK)' } : {}),
            },
          }));
        if (transactItems.length > 0) {
          await this.awsDocClient.send(
            new TransactWriteCommand({ TransactItems: transactItems })
          );
        }
      }
    } catch (error) {
      this.items = snapshot;
      throw error;
    }
  }
}

export const dbStore = new DynamoSingleTableStore();
