-- Noifla · permessi minimi sulle tabelle (revisione di sicurezza, dicembre 2026)
--
-- Oggi le regole RLS (solo is_admin()) proteggono già tutte le tabelle. Questa migrazione
-- toglie i permessi che non servono, così un errore futuro in una regola non basta
-- a esporre dei dati:
--   • anon (chi visita il sito senza login) non tocca nessuna tabella: l'area clienti
--     passa solo dalle funzioni client_portal / client_portal_create_ticket con il codice personale;
--   • authenticated (l'admin col login) perde TRUNCATE, TRIGGER e REFERENCES, che il
--     gestionale non usa (TRUNCATE in Postgres non passa dalle regole RLS);
--   • le tabelle create in futuro nascono già senza questi permessi.

revoke all on all tables in schema public from anon;
revoke truncate, trigger, references on all tables in schema public from authenticated;

alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke truncate, trigger, references on tables from authenticated;
