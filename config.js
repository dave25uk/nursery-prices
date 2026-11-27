/* Shared configuration for both pages.
 *
 * The Supabase anon key is deliberately public: it is only allowed to READ the
 * price list (see README.md -> "Supabase security"). Every write goes through
 * /api/products, which requires the admin PIN and uses the service-role key
 * that never leaves the server.
 */
window.NURSERY_CONFIG = {
    supabaseUrl: 'https://xnjsvclilulxxnuvyfla.supabase.co',
    supabaseKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InhuanN2Y2xpbHVseHhudXZ5ZmxhIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU4OTM0NjYsImV4cCI6MjA5MTQ2OTQ2Nn0.jJheSQImSYPRaALGyuUNU5bkUl2D7SihcolMdk7dBDI'
};
