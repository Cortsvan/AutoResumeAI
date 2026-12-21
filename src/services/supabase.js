import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL || '';
const supabaseAnonKey =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
  '';

const REMEMBER_ME_KEY = 'autoresumeai_remember_me';
const REMEMBERED_EMAIL_KEY = 'autoresumeai_remembered_email';

const getStorage = (kind) => {
  try {
    return typeof window !== 'undefined' ? window[kind] : null;
  } catch {
    return null;
  }
};

export function getRememberMePreference() {
  const ls = getStorage('localStorage');
  if (!ls) return true;
  try {
    const raw = ls.getItem(REMEMBER_ME_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setRememberMePreference(remember) {
  const ls = getStorage('localStorage');
  if (!ls) return;
  try {
    ls.setItem(REMEMBER_ME_KEY, remember ? 'true' : 'false');
  } catch {
    /* ignore storage errors */
  }
}

export function getRememberedEmail() {
  const ls = getStorage('localStorage');
  if (!ls) return '';
  try {
    return ls.getItem(REMEMBERED_EMAIL_KEY) || '';
  } catch {
    return '';
  }
}

export function setRememberedEmail(email) {
  const ls = getStorage('localStorage');
  if (!ls) return;
  try {
    if (email) ls.setItem(REMEMBERED_EMAIL_KEY, email);
    else ls.removeItem(REMEMBERED_EMAIL_KEY);
  } catch {
    /* ignore storage errors */
  }
}

// Routes Supabase session storage to localStorage (Remember me ON) or sessionStorage (OFF).
const authStorage = {
  getItem(key) {
    const ss = getStorage('sessionStorage');
    const ls = getStorage('localStorage');
    try {
      const fromSession = ss?.getItem(key);
      if (fromSession !== null && fromSession !== undefined) return fromSession;
      return ls?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  setItem(key, value) {
    const ss = getStorage('sessionStorage');
    const ls = getStorage('localStorage');
    try {
      if (getRememberMePreference()) {
        ls?.setItem(key, value);
        ss?.removeItem(key);
      } else {
        ss?.setItem(key, value);
        ls?.removeItem(key);
      }
    } catch {
      /* ignore storage errors */
    }
  },
  removeItem(key) {
    const ss = getStorage('sessionStorage');
    const ls = getStorage('localStorage');
    try {
      ss?.removeItem(key);
      ls?.removeItem(key);
    } catch {
      /* ignore storage errors */
    }
  },
};

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        storage: authStorage,
      },
    })
  : null;

/**
 * Returns the current active session access token for API requests.
 */
export async function getSessionToken() {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token || null;
  } catch {
    return null;
  }
}

/**
 * Fetches the user profile and today's usage from Supabase.
 */
export async function fetchCurrentProfile(userId) {
  if (!supabase || !userId) return null;
  try {
    const todayStr = new Date().toISOString().slice(0, 10);

    const [profileRes, usageRes] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
      supabase
        .from('daily_usage')
        .select('request_count, total_tokens, estimated_cost_usd')
        .eq('user_id', userId)
        .eq('usage_date', todayStr)
        .maybeSingle(),
    ]);

    const profile = profileRes.data || null;
    const usage = usageRes.data || null;

    if (!profile) return null;

    const todayUsed = usage?.request_count || 0;
    const dailyLimit = profile.daily_limit || 10;
    const isUnlimited = Boolean(profile.is_unlimited || profile.role === 'admin');

    return {
      ...profile,
      todayUsed,
      remainingToday: isUnlimited ? null : Math.max(0, dailyLimit - todayUsed),
    };
  } catch (err) {
    console.error('Error fetching profile from Supabase:', err);
    return null;
  }
}
