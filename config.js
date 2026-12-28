// Supabase project connection (public anon key — safe for client-side use, access is limited by RLS policies)
const SUPABASE_URL = "https://duewkdohqiplgdrjbjpq.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR1ZXdrZG9ocWlwbGdkcmpianBxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0MDg2OTQsImV4cCI6MjA5NTk4NDY5NH0.sjJHGfQluBt--WBxt1bnd6R_gen6oID--7RK9vLdnbM";
if (typeof module !== "undefined") module.exports = { SUPABASE_URL, SUPABASE_ANON_KEY };
