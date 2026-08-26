import { createClient } from '@supabase/supabase-js';

// Same free Supabase project ("indian-flavors") used by the reservation
// form and the ordering site. The publishable key is safe to ship
// client-side: what this screen can read/update is entirely controlled
// by row-level-security policies tied to a logged-in staff account.
const SUPABASE_URL = 'https://zzdiibzoalmymgbztepf.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_96be9YWDCuHOD9-rmGVkeg_5RTW8Jx7';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
