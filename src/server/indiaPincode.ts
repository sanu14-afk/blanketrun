export interface ResolvedIndianPin {
  pinCode: string;
  lat: number;
  lng: number;
  label: string;
  state: string;
  source: 'exact-table' | 'nominatim' | 'indiapost-region' | 'default-india';
}

const EXACT_INDIAN_PINS: Record<string, { lat: number; lng: number; label: string; state: string }> = {
  '110001': { lat: 28.6315, lng: 77.2167, label: 'Connaught Place, New Delhi', state: 'Delhi' },
  '110006': { lat: 28.6675, lng: 77.2282, label: 'Kashmere Gate, North Delhi', state: 'Delhi' },
  '110016': { lat: 28.5494, lng: 77.2001, label: 'Hauz Khas, South Delhi', state: 'Delhi' },
  '110025': { lat: 28.5625, lng: 77.2842, label: 'Jamia Nagar, New Delhi', state: 'Delhi' },
  '122001': { lat: 28.4595, lng: 77.0266, label: 'Gurugram City, Haryana', state: 'Haryana' },
  '141001': { lat: 30.901, lng: 75.8573, label: 'Ludhiana Central', state: 'Punjab' },
  '143001': { lat: 31.634, lng: 74.8723, label: 'Amritsar City', state: 'Punjab' },
  '160017': { lat: 30.7398, lng: 76.7827, label: 'Sector 17, Chandigarh', state: 'Chandigarh' },
  '171001': { lat: 31.1048, lng: 77.1734, label: 'The Ridge, Shimla', state: 'Himachal Pradesh' },
  '175131': { lat: 32.2432, lng: 77.1892, label: 'Manali, Kullu', state: 'Himachal Pradesh' },
  '180001': { lat: 32.7266, lng: 74.857, label: 'Jammu Tawi', state: 'Jammu & Kashmir' },
  '190001': { lat: 34.0837, lng: 74.7973, label: 'Lal Chowk, Srinagar', state: 'Jammu & Kashmir' },
  '194101': { lat: 34.1526, lng: 77.5771, label: 'Leh, Ladakh', state: 'Ladakh' },
  '201301': { lat: 28.5708, lng: 77.3261, label: 'Sector 18, Noida', state: 'Uttar Pradesh' },
  '208001': { lat: 26.4499, lng: 80.3319, label: 'Kanpur Central', state: 'Uttar Pradesh' },
  '221001': { lat: 25.3176, lng: 82.9739, label: 'Varanasi City', state: 'Uttar Pradesh' },
  '226001': { lat: 26.8467, lng: 80.9462, label: 'Hazratganj, Lucknow', state: 'Uttar Pradesh' },
  '248001': { lat: 30.3165, lng: 78.0322, label: 'Clock Tower, Dehradun', state: 'Uttarakhand' },
  '263001': { lat: 29.3919, lng: 79.4542, label: 'Nainital', state: 'Uttarakhand' },
  '302001': { lat: 26.9124, lng: 75.7873, label: 'MI Road, Jaipur', state: 'Rajasthan' },
  '313001': { lat: 24.5854, lng: 73.7125, label: 'Udaipur City', state: 'Rajasthan' },
  '342001': { lat: 26.2389, lng: 73.0243, label: 'Jodhpur City', state: 'Rajasthan' },
  '380001': { lat: 23.0225, lng: 72.5714, label: 'Lal Darwaza, Ahmedabad', state: 'Gujarat' },
  '395001': { lat: 21.1702, lng: 72.8311, label: 'Surat City', state: 'Gujarat' },
  '400001': { lat: 18.9388, lng: 72.8354, label: 'Fort, South Mumbai', state: 'Maharashtra' },
  '400050': { lat: 19.0596, lng: 72.8295, label: 'Bandra West, Mumbai', state: 'Maharashtra' },
  '403001': { lat: 15.4909, lng: 73.8278, label: 'Panaji, Goa', state: 'Goa' },
  '411001': { lat: 18.5204, lng: 73.8567, label: 'Pune Camp', state: 'Maharashtra' },
  '440001': { lat: 21.1458, lng: 79.0882, label: 'Sitabuldi, Nagpur', state: 'Maharashtra' },
  '452001': { lat: 22.7196, lng: 75.8577, label: 'Indore City', state: 'Madhya Pradesh' },
  '462001': { lat: 23.2599, lng: 77.4126, label: 'Bhopal City', state: 'Madhya Pradesh' },
  '492001': { lat: 21.2514, lng: 81.6296, label: 'Raipur City', state: 'Chhattisgarh' },
  '500001': { lat: 17.385, lng: 78.4867, label: 'Abids, Hyderabad', state: 'Telangana' },
  '520001': { lat: 16.5062, lng: 80.648, label: 'Vijayawada', state: 'Andhra Pradesh' },
  '530001': { lat: 17.6868, lng: 83.2185, label: 'Visakhapatnam', state: 'Andhra Pradesh' },
  '560001': { lat: 12.9716, lng: 77.5946, label: 'MG Road, Bengaluru', state: 'Karnataka' },
  '570001': { lat: 12.2958, lng: 76.6394, label: 'Mysuru City', state: 'Karnataka' },
  '575001': { lat: 12.9141, lng: 74.856, label: 'Mangaluru', state: 'Karnataka' },
  '600001': { lat: 13.0827, lng: 80.2707, label: 'Parrys, Chennai', state: 'Tamil Nadu' },
  '620001': { lat: 10.7905, lng: 78.7047, label: 'Tiruchirappalli', state: 'Tamil Nadu' },
  '625001': { lat: 9.9252, lng: 78.1198, label: 'Madurai City', state: 'Tamil Nadu' },
  '641001': { lat: 11.0168, lng: 76.9558, label: 'Coimbatore City', state: 'Tamil Nadu' },
  '673001': { lat: 11.2588, lng: 75.7804, label: 'Kozhikode', state: 'Kerala' },
  '682001': { lat: 9.9312, lng: 76.2673, label: 'Fort Kochi', state: 'Kerala' },
  '695001': { lat: 8.5241, lng: 76.9366, label: 'Thiruvananthapuram', state: 'Kerala' },
  '700001': { lat: 22.5726, lng: 88.3639, label: 'BBD Bagh, Kolkata', state: 'West Bengal' },
  '734101': { lat: 27.041, lng: 88.2663, label: 'Darjeeling', state: 'West Bengal' },
  '737101': { lat: 27.3314, lng: 88.6138, label: 'Gangtok', state: 'Sikkim' },
  '751001': { lat: 20.2961, lng: 85.8245, label: 'Bhubaneswar', state: 'Odisha' },
  '781001': { lat: 26.1445, lng: 91.7362, label: 'Panbazar, Guwahati', state: 'Assam' },
  '793001': { lat: 25.5788, lng: 91.8933, label: 'Shillong', state: 'Meghalaya' },
  '795001': { lat: 24.817, lng: 93.9368, label: 'Imphal', state: 'Manipur' },
  '800001': { lat: 25.5941, lng: 85.1376, label: 'Patna GPO', state: 'Bihar' },
  '834001': { lat: 23.3441, lng: 85.3096, label: 'Ranchi City', state: 'Jharkhand' },
};

// Complete 2-digit Indian Postal Sub-Region mapping (11 to 85) covering all states & UTs
const PIN_PREFIX_2_REGIONS: Record<string, { lat: number; lng: number; label: string; state: string }> = {
  '11': { lat: 28.6139, lng: 77.209, label: 'New Delhi Region', state: 'Delhi' },
  '12': { lat: 28.4595, lng: 77.0266, label: 'South Haryana Region', state: 'Haryana' },
  '13': { lat: 29.6857, lng: 76.9905, label: 'North Haryana Region', state: 'Haryana' },
  '14': { lat: 31.326, lng: 75.5762, label: 'Central Punjab Region', state: 'Punjab' },
  '15': { lat: 30.211, lng: 74.9455, label: 'Malwa Punjab Region', state: 'Punjab' },
  '16': { lat: 30.7333, lng: 76.7794, label: 'Chandigarh / Rupnagar', state: 'Chandigarh' },
  '17': { lat: 31.1048, lng: 77.1734, label: 'Himachal Pradesh Region', state: 'Himachal Pradesh' },
  '18': { lat: 32.7266, lng: 74.857, label: 'Jammu Region', state: 'Jammu & Kashmir' },
  '19': { lat: 34.0837, lng: 74.7973, label: 'Kashmir / Ladakh Region', state: 'Jammu & Kashmir' },
  '20': { lat: 28.4744, lng: 77.504, label: 'Western UP / NCR', state: 'Uttar Pradesh' },
  '21': { lat: 25.4358, lng: 81.8463, label: 'Prayagraj Region', state: 'Uttar Pradesh' },
  '22': { lat: 26.8467, lng: 80.9462, label: 'Lucknow / Awadh Region', state: 'Uttar Pradesh' },
  '23': { lat: 25.3176, lng: 82.9739, label: 'Varanasi / Purvanchal', state: 'Uttar Pradesh' },
  '24': { lat: 29.9457, lng: 78.1642, label: 'Garhwal / Rohilkhand', state: 'Uttarakhand' },
  '25': { lat: 28.9845, lng: 77.7064, label: 'Meerut Region', state: 'Uttar Pradesh' },
  '26': { lat: 29.2183, lng: 79.513, label: 'Kumaon / Haldwani', state: 'Uttarakhand' },
  '27': { lat: 26.7606, lng: 83.3732, label: 'Gorakhpur Region', state: 'Uttar Pradesh' },
  '28': { lat: 27.1767, lng: 78.0081, label: 'Agra / Jhansi Region', state: 'Uttar Pradesh' },
  '30': { lat: 26.9124, lng: 75.7873, label: 'Jaipur Region', state: 'Rajasthan' },
  '31': { lat: 24.5854, lng: 73.7125, label: 'Mewar / Udaipur Region', state: 'Rajasthan' },
  '32': { lat: 25.2138, lng: 75.8648, label: 'Kota / Hadoti Region', state: 'Rajasthan' },
  '33': { lat: 28.0229, lng: 73.3119, label: 'Bikaner / Shekhawati', state: 'Rajasthan' },
  '34': { lat: 26.2389, lng: 73.0243, label: 'Marwar / Jodhpur Region', state: 'Rajasthan' },
  '36': { lat: 22.3039, lng: 70.8022, label: 'Saurashtra / Rajkot', state: 'Gujarat' },
  '37': { lat: 23.242, lng: 69.6669, label: 'Kutch Region', state: 'Gujarat' },
  '38': { lat: 23.0225, lng: 72.5714, label: 'Ahmedabad / North Gujarat', state: 'Gujarat' },
  '39': { lat: 21.1702, lng: 72.8311, label: 'South Gujarat / Surat', state: 'Gujarat' },
  '40': { lat: 19.076, lng: 72.8777, label: 'Mumbai / Konkan / Goa', state: 'Maharashtra' },
  '41': { lat: 18.5204, lng: 73.8567, label: 'Pune / Western Maharashtra', state: 'Maharashtra' },
  '42': { lat: 19.9975, lng: 73.7898, label: 'Nashik / North Maharashtra', state: 'Maharashtra' },
  '43': { lat: 19.8762, lng: 75.3433, label: 'Marathwada Region', state: 'Maharashtra' },
  '44': { lat: 21.1458, lng: 79.0882, label: 'Vidarbha / Nagpur Region', state: 'Maharashtra' },
  '45': { lat: 22.7196, lng: 75.8577, label: 'Malwa / Indore Region', state: 'Madhya Pradesh' },
  '46': { lat: 23.2599, lng: 77.4126, label: 'Bhopal Region', state: 'Madhya Pradesh' },
  '47': { lat: 26.2183, lng: 78.1828, label: 'Gwalior / Chambal Region', state: 'Madhya Pradesh' },
  '48': { lat: 23.1815, lng: 79.9864, label: 'Jabalpur / Rewa Region', state: 'Madhya Pradesh' },
  '49': { lat: 21.2514, lng: 81.6296, label: 'Chhattisgarh Region', state: 'Chhattisgarh' },
  '50': { lat: 17.385, lng: 78.4867, label: 'Telangana Region', state: 'Telangana' },
  '51': { lat: 14.4426, lng: 79.9865, label: 'Rayalaseema / South AP', state: 'Andhra Pradesh' },
  '52': { lat: 16.5062, lng: 80.648, label: 'Coastal Andhra / Vijayawada', state: 'Andhra Pradesh' },
  '53': { lat: 17.6868, lng: 83.2185, label: 'North Coastal Andhra', state: 'Andhra Pradesh' },
  '56': { lat: 12.9716, lng: 77.5946, label: 'Bengaluru Region', state: 'Karnataka' },
  '57': { lat: 12.2958, lng: 76.6394, label: 'Mysuru / Coastal Karnataka', state: 'Karnataka' },
  '58': { lat: 15.3647, lng: 75.124, label: 'North Karnataka / Hubballi', state: 'Karnataka' },
  '59': { lat: 15.8497, lng: 74.4977, label: 'Belagavi Region', state: 'Karnataka' },
  '60': { lat: 13.0827, lng: 80.2707, label: 'Chennai / North Tamil Nadu', state: 'Tamil Nadu' },
  '61': { lat: 10.787, lng: 79.1378, label: 'Thanjavur / Delta Region', state: 'Tamil Nadu' },
  '62': { lat: 9.9252, lng: 78.1198, label: 'Madurai / South Tamil Nadu', state: 'Tamil Nadu' },
  '63': { lat: 11.6643, lng: 78.146, label: 'Salem / Erode Region', state: 'Tamil Nadu' },
  '64': { lat: 11.0168, lng: 76.9558, label: 'Coimbatore / Nilgiris', state: 'Tamil Nadu' },
  '67': { lat: 11.2588, lng: 75.7804, label: 'Malabar / North Kerala', state: 'Kerala' },
  '68': { lat: 9.9312, lng: 76.2673, label: 'Central Kerala / Kochi', state: 'Kerala' },
  '69': { lat: 8.5241, lng: 76.9366, label: 'South Kerala / Trivandrum', state: 'Kerala' },
  '70': { lat: 22.5726, lng: 88.3639, label: 'Kolkata Metro', state: 'West Bengal' },
  '71': { lat: 23.2324, lng: 87.8615, label: 'South Bengal / Howrah', state: 'West Bengal' },
  '72': { lat: 22.4257, lng: 87.3199, label: 'Paschim Medinipur Region', state: 'West Bengal' },
  '73': { lat: 26.7271, lng: 88.3953, label: 'North Bengal / Sikkim', state: 'West Bengal' },
  '74': { lat: 23.4057, lng: 88.4926, label: 'Nadia / North 24 Parganas', state: 'West Bengal' },
  '75': { lat: 20.2961, lng: 85.8245, label: 'Coastal Odisha', state: 'Odisha' },
  '76': { lat: 19.315, lng: 84.7941, label: 'South / Western Odisha', state: 'Odisha' },
  '77': { lat: 21.4669, lng: 83.9812, label: 'Sambalpur / North Odisha', state: 'Odisha' },
  '78': { lat: 26.1445, lng: 91.7362, label: 'Assam Region', state: 'Assam' },
  '79': { lat: 25.5788, lng: 91.8933, label: 'Northeast India Region', state: 'Northeast States' },
  '80': { lat: 25.5941, lng: 85.1376, label: 'Patna / Central Bihar', state: 'Bihar' },
  '81': { lat: 25.2425, lng: 86.9842, label: 'Bhagalpur / East Bihar', state: 'Bihar' },
  '82': { lat: 24.7914, lng: 85.0002, label: 'Gaya / Magadh / Dhanbad', state: 'Bihar' },
  '83': { lat: 23.3441, lng: 85.3096, label: 'Ranchi / Jharkhand Region', state: 'Jharkhand' },
  '84': { lat: 26.1197, lng: 85.391, label: 'Muzaffarpur / North Bihar', state: 'Bihar' },
  '85': { lat: 25.7771, lng: 87.4753, label: 'Purnia / Kosi Region', state: 'Bihar' },
};

const pinCache = new Map<string, ResolvedIndianPin>();

export function isValidIndianPin(pin: string): boolean {
  return /^[1-8][0-9]{5}$/.test(pin.trim());
}

export async function resolveIndianPinCode(rawPin?: string): Promise<ResolvedIndianPin> {
  const clean = (rawPin || '').trim();
  if (!isValidIndianPin(clean)) {
    return {
      pinCode: clean || '110001',
      lat: 28.6315,
      lng: 77.2167,
      label: 'Connaught Place, New Delhi',
      state: 'Delhi',
      source: 'default-india',
    };
  }

  const cached = pinCache.get(clean);
  if (cached) return cached;

  const exact = EXACT_INDIAN_PINS[clean];
  if (exact) {
    const resolved: ResolvedIndianPin = {
      pinCode: clean,
      ...exact,
      source: 'exact-table',
    };
    pinCache.set(clean, resolved);
    return resolved;
  }

  // Try live OpenStreetMap Nominatim + India Post official PIN API for any of India's 19,000+ PIN codes
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);

    const [nomRes, postRes] = await Promise.allSettled([
      fetch(
        `https://nominatim.openstreetmap.org/search?postalcode=${clean}&countrycodes=in&format=json&limit=1`,
        {
          signal: controller.signal,
          headers: { 'User-Agent': 'ReliefRouteIndia/1.0 (humanitarian-logistics)' },
        }
      ),
      fetch(`https://api.postalpincode.in/pincode/${clean}`, {
        signal: controller.signal,
      }),
    ]);
    clearTimeout(timer);

    let postOfficeLabel = '';
    let postState = '';
    if (postRes.status === 'fulfilled' && postRes.value.ok) {
      const postJson = (await postRes.value.json()) as Array<{
        Status?: string;
        PostOffice?: Array<{ Name?: string; District?: string; State?: string }>;
      }>;
      const po = postJson?.[0]?.PostOffice?.[0];
      if (po) {
        postOfficeLabel = [po.Name, po.District].filter(Boolean).join(', ');
        postState = po.State || '';
      }
    }

    if (nomRes.status === 'fulfilled' && nomRes.value.ok) {
      const nomJson = (await nomRes.value.json()) as Array<{
        lat: string;
        lon: string;
        display_name?: string;
      }>;
      if (nomJson.length > 0) {
        const lat = Number(nomJson[0].lat);
        const lng = Number(nomJson[0].lon);
        if (Number.isFinite(lat) && Number.isFinite(lng)) {
          const prefix2 = clean.slice(0, 2);
          const fallbackRegion = PIN_PREFIX_2_REGIONS[prefix2];
          const resolved: ResolvedIndianPin = {
            pinCode: clean,
            lat,
            lng,
            label:
              postOfficeLabel ||
              nomJson[0].display_name?.split(',').slice(0, 2).join(', ') ||
              fallbackRegion?.label ||
              `PIN ${clean}`,
            state: postState || fallbackRegion?.state || 'India',
            source: 'nominatim',
          };
          pinCache.set(clean, resolved);
          return resolved;
        }
      }
    }

    // If India Post returned district/state even when Nominatim didn't return coordinates, use postal prefix coords + exact district name
    if (postOfficeLabel) {
      const prefix2 = clean.slice(0, 2);
      const region = PIN_PREFIX_2_REGIONS[prefix2] || {
        lat: 22.5937,
        lng: 78.9629,
        label: 'India',
        state: 'India',
      };
      // Deterministic micro-offset inside the postal district so distinct PINs separate cleanly
      const subOffset = ((Number(clean.slice(3)) % 100) - 50) * 0.004;
      const resolved: ResolvedIndianPin = {
        pinCode: clean,
        lat: Number((region.lat + subOffset).toFixed(4)),
        lng: Number((region.lng + subOffset * 0.8).toFixed(4)),
        label: postOfficeLabel,
        state: postState || region.state,
        source: 'indiapost-region',
      };
      pinCache.set(clean, resolved);
      return resolved;
    }
  } catch {
    // Fall back cleanly to deterministic 2-digit Indian Postal Region mapping
  }

  const prefix2 = clean.slice(0, 2);
  const region = PIN_PREFIX_2_REGIONS[prefix2] || {
    lat: 22.5937,
    lng: 78.9629,
    label: `India Postal Zone ${clean[0]}`,
    state: 'India',
  };
  const subOffset = ((Number(clean.slice(2)) % 100) - 50) * 0.005;
  const fallback: ResolvedIndianPin = {
    pinCode: clean,
    lat: Number((region.lat + subOffset).toFixed(4)),
    lng: Number((region.lng - subOffset * 0.7).toFixed(4)),
    label: `${region.label} (PIN ${clean})`,
    state: region.state,
    source: 'indiapost-region',
  };
  pinCache.set(clean, fallback);
  return fallback;
}
