import { useEffect, useState } from 'react';
import { AppUser, AuthUser, UserRole } from '../types';
import { normalizePermissions } from '../config/permissions';
import { locationManagementEnabled } from '../config/complex';
import { supabase } from '../lib/supabase';
import { authUserFromProfile, InvalidProfileSession } from '../utils/sessionProfile';
import { bookingPushService } from '../services/bookingPushService';
import { startUserActivityTracking } from '../utils/userActivity';

const normalizeUsername = (value: string) => value.trim().toLowerCase();

export const useAuth = () => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!user?.id || !supabase) return;
    return startUserActivityTracking(async () => {
      const { error } = await supabase.rpc('record_user_activity');
      // Keep existing installations usable until their migration is applied.
      if (error?.code === 'PGRST202' || error?.code === '42883') return false;
      if (error) throw error;
    });
  }, [user?.id]);

  const invokeEdgeFunction = async (functionName: string, payload?: Record<string, unknown>, method = 'POST') => {
    const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
    const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !anonKey || !supabase) {
      throw new Error('Supabase no esta configurado');
    }

    const sessionToken = (await supabase.auth.getSession()).data.session?.access_token;
    const functionsUrl = import.meta.env.VITE_SUPABASE_FUNCTIONS_URL || `${supabaseUrl}/functions/v1`;
    const response = await fetch(`${functionsUrl}/${functionName}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${sessionToken || anonKey}`,
        'apikey': anonKey,
      },
      body: method === 'GET' ? undefined : JSON.stringify(payload ?? {}),
    });

    const responseText = await response.text();
    const responseData = responseText
      ? (() => {
          try {
            return JSON.parse(responseText);
          } catch {
            return { error: responseText };
          }
        })()
      : {};

    if (!response.ok) {
      throw new Error(
        typeof responseData?.error === 'string'
          ? responseData.error
          : `Error ejecutando ${functionName} (${response.status})`
      );
    }

    return responseData;
  };

  const loadUserFromSession = async (session: any) => {
    if (!session?.user || !supabase) {
      setUser(null);
      return null;
    }

    try {
      let { data: profileById, error: profileByIdError } = await supabase
        .from('user_profiles')
        .select(locationManagementEnabled ? 'id, username, role, player_id, is_active, permissions, court_ids' : 'id, username, role, player_id, is_active, permissions')
        .eq('id', session.user.id)
        .maybeSingle();

      // Existing installations remain usable until this migration is released.
      if (profileByIdError?.code === '42703') {
        const legacy = await supabase.from('user_profiles')
          .select('id, username, role, player_id, is_active, permissions').eq('id', session.user.id).maybeSingle();
        profileById = legacy.data;
        profileByIdError = legacy.error;
      }

      if (profileByIdError) {
        throw profileByIdError;
      }

      const authUser = authUserFromProfile(session.user.id, profileById);

      setUser(authUser);
      return authUser;
    } catch (err) {
      console.error('Error loading profile from Supabase:', err);
      setUser(null);
      setError(err instanceof Error ? err.message : 'No se pudo validar la sesión. Ingresá nuevamente.');
      if (err instanceof InvalidProfileSession) await supabase.auth.signOut({ scope: 'local' });
      return null;
    }
  };

  useEffect(() => {
    setLoading(true);

    if (!supabase) {
      setError('Supabase no esta configurado');
      setLoading(false);
      return;
    }

    (async () => {
      try {
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();

        if (sessionError) {
          throw sessionError;
        }

        await loadUserFromSession(session);
      } catch (err) {
        console.error('Error initializing auth:', err);
        setUser(null);
      } finally {
        setLoading(false);
      }
    })();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_, session) => {
      (async () => {
        await loadUserFromSession(session);
        setLoading(false);
      })();
    });

    const refreshPermissions = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (session) await loadUserFromSession(session);
    };
    window.addEventListener('focus', refreshPermissions);
    const refreshTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshPermissions();
    }, 30000);
    return () => {
      window.removeEventListener('focus', refreshPermissions);
      window.clearInterval(refreshTimer);
      subscription?.unsubscribe();
    };
  }, []);

  const signIn = async (username: string, password: string) => {
    setError(null);
    setLoading(true);

    try {
      if (!supabase) {
        throw new Error('Supabase no esta configurado');
      }

      const trimmedUsername = username.trim();
      const normalizedUsername = normalizeUsername(username);
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
      const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

      if (!supabaseUrl || !anonKey) {
        throw new Error('Supabase no esta configurado');
      }

      const functionsUrl = import.meta.env.VITE_SUPABASE_FUNCTIONS_URL || `${supabaseUrl}/functions/v1`;
      const loginResponse = await fetch(`${functionsUrl}/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${anonKey}`,
        },
        body: JSON.stringify({ username: trimmedUsername || normalizedUsername, password }),
      });

      const loginResponseText = await loginResponse.text();
      const loginData = loginResponseText
        ? (() => {
            try {
              return JSON.parse(loginResponseText);
            } catch {
              return { error: loginResponseText };
            }
          })()
        : {};

      if (!loginResponse.ok) {
        const errorMessage =
          typeof loginData?.error === 'string'
            ? loginData.error
            : 'Usuario o contrasena incorrectos';
        setError(errorMessage);
        setLoading(false);
        return { success: false, error: errorMessage };
      }

      const { user: loginUser } = loginData;

      if (!loginUser?.email) {
        const errorMessage = 'El usuario no tiene email de autenticacion asociado';
        setError(errorMessage);
        setLoading(false);
        return { success: false, error: errorMessage };
      }

      const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
        email: loginUser.email,
        password,
      });

      if (signInError || !signInData.user) {
        const errorMessage = signInError?.message || 'Error al autenticar con Supabase';
        setError(errorMessage);
        setLoading(false);
        return { success: false, error: errorMessage };
      }

      const loadedUser = await loadUserFromSession(signInData.session);
      if (!loadedUser) {
        setError('No se pudo cargar el perfil del usuario');
        setLoading(false);
        return { success: false, error: 'No se pudo cargar el perfil del usuario' };
      }
      setLoading(false);
      return { success: true };
    } catch (err) {
      console.error('Sign in error:', err);
      const errorMessage = err instanceof Error ? err.message : 'Error al iniciar sesion';
      setError(errorMessage);
      setLoading(false);
      return { success: false, error: errorMessage };
    }
  };

  const signOut = async () => {
    try {
      if (supabase) {
        await bookingPushService.disable().catch(() => { /* Auth session deletion also revokes server push subscriptions. */ });
        await supabase.auth.signOut();
      }
      setUser(null);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const requireCourtAssignmentSupport = async () => {
    try {
      const capability = await invokeEdgeFunction('create-user', undefined, 'GET');
      if (capability.courtAssignmentSupported !== true) throw new Error('unavailable');
    } catch {
      throw new Error('La asignación de canchas todavía no está habilitada en esta base. Falta aplicar la actualización del servidor.');
    }
  };

  const createUserAccount = async (
    username: string,
    password: string,
    role: UserRole,
    playerId?: string,
    permissions: string[] = [],
    courtIds: string[] | null = null
  ) => {
    try {
      if (role === 'player' && !playerId) {
        return { success: false, error: 'Debe seleccionar un jugador para el rol de jugador' };
      }

      if (locationManagementEnabled && role === 'employee' && courtIds !== null) await requireCourtAssignmentSupport();

      await invokeEdgeFunction('create-user', {
        username,
        password,
        playerId: playerId || null,
        role,
        permissions: role === 'employee' ? normalizePermissions(permissions) : [],
        ...(locationManagementEnabled ? { courtIds: role === 'employee' ? courtIds : null } : {}),
      });

      return { success: true };
    } catch (err) {
      console.error('Error creando usuario:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Error creando usuario' };
    }
  };

  const updateUserRole = async (
    userId: string,
    role: UserRole,
    playerId?: string,
    permissions: string[] = [],
    courtIds: string[] | null = null
  ) => {
    try {
      if (role === 'player' && !playerId) {
        return { success: false, error: 'Debe seleccionar un jugador para el rol de jugador' };
      }

      if (locationManagementEnabled && role === 'employee' && courtIds !== null) await requireCourtAssignmentSupport();

      await invokeEdgeFunction('update-user-role', {
        userId,
        role,
        playerId: role === 'player' ? playerId : null,
        permissions: role === 'employee' ? normalizePermissions(permissions) : [],
        ...(locationManagementEnabled ? { courtIds: role === 'employee' ? courtIds : null } : {}),
      });

      if (user?.id === userId) {
        setUser((prev) => prev ? {
          ...prev,
          role,
          playerId: role === 'player' ? playerId : undefined,
          permissions: role === 'employee' ? normalizePermissions(permissions) : [],
          courtIds: locationManagementEnabled && role === 'employee' ? courtIds : null,
        } : prev);
      }

      return { success: true };
    } catch (err) {
      console.error('Error updating user role:', err);
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Error al actualizar el rol',
      };
    }
  };

  const updatePassword = async (newPassword: string) => {
    if (!user || !supabase) {
      return { success: false, error: 'No hay usuario autenticado' };
    }

    try {
      await invokeEdgeFunction('reset-user-password', { userId: user.id, newPassword });
      return { success: true };
    } catch (err) {
      console.error('Error updating password:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Error updating password' };
    }
  };

  const getAllUsers = async (): Promise<AppUser[]> => {
    try {
      const response = await invokeEdgeFunction('get-all-users', undefined, 'GET');
      return response.users || [];
    } catch (err) {
      console.error('Error in getAllUsers:', err);
      throw err;
    }
  };

  const toggleUserStatus = async (userId: string, isActive: boolean) => {
    await invokeEdgeFunction('toggle-user-status', { userId, isActive });

    if (user?.id === userId && !isActive) {
      await signOut();
    }
  };

  const deleteUser = async (userId: string) => {
    await invokeEdgeFunction('delete-user', { userId });

    if (user?.id === userId) {
      await signOut();
    }
  };

  const resetUserPassword = async (userId: string, newPassword: string) => {
    try {
      await invokeEdgeFunction('reset-user-password', { userId, newPassword });
      return { success: true };
    } catch (err) {
      console.error('Error resetting user password:', err);
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Error al cambiar la contrasena',
      };
    }
  };

  const isAdmin = () => user?.role === 'admin';
  const isPlayer = () => user?.role === 'player';
  const isEmployee = () => user?.role === 'employee';
  const isAuthenticated = () => !!user;

  return {
    user,
    loading,
    error,
    signIn,
    signOut,
    createUserAccount,
    updateUserRole,
    updatePassword,
    getAllUsers,
    toggleUserStatus,
    deleteUser,
    resetUserPassword,
    isAdmin,
    isPlayer,
    isEmployee,
    isAuthenticated,
  };
};
