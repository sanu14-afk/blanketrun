import React, { useState } from 'react';
import type { UserRole } from './types/reliefroute.ts';
import { AuthProvider, useAuth } from './context/AuthContext.tsx';
import { PopupProvider } from './context/PopupContext.tsx';
import { AdminDashboard } from './pages/AdminDashboard.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { DonorDashboard } from './pages/DonorDashboard.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { ShelterDashboard } from './pages/ShelterDashboard.tsx';
import { VolunteerDashboard } from './pages/VolunteerDashboard.tsx';

type ViewState =
  | { view: 'home' }
  | { view: 'auth'; mode: 'login' | 'register'; role: UserRole }
  | { view: 'dashboard' };

function AppRouter() {
  const { user } = useAuth();
  const [state, setState] = useState<ViewState>({ view: 'home' });

  if (state.view === 'dashboard') {
    if (!user) {
      return (
        <AuthPage
          initialMode="login"
          initialRole="donor"
          onBackHome={() => setState({ view: 'home' })}
          onSuccess={() => setState({ view: 'dashboard' })}
        />
      );
    }

    // Strict role-based dashboard isolation: user can only ever mount their authenticated role's dashboard
    if (user.role === 'donor') {
      return <DonorDashboard onBackHome={() => setState({ view: 'home' })} />;
    }
    if (user.role === 'volunteer') {
      return <VolunteerDashboard onBackHome={() => setState({ view: 'home' })} />;
    }
    if (user.role === 'shelter') {
      return <ShelterDashboard onBackHome={() => setState({ view: 'home' })} />;
    }
    return <AdminDashboard onBackHome={() => setState({ view: 'home' })} />;
  }

  if (state.view === 'auth') {
    return (
      <AuthPage
        initialMode={state.mode}
        initialRole={state.role}
        onBackHome={() => setState({ view: 'home' })}
        onSuccess={() => setState({ view: 'dashboard' })}
      />
    );
  }

  return (
    <HomePage
      onNavigateAuth={(mode, role = 'donor') => setState({ view: 'auth', mode, role })}
      onOpenDashboard={() => setState({ view: 'dashboard' })}
    />
  );
}

export default function App() {
  return (
    <AuthProvider>
      <PopupProvider>
        <AppRouter />
      </PopupProvider>
    </AuthProvider>
  );
}
