-- Indirizzo dei clienti: con la posizione (lat, lng) i clienti compaiono nella mappa
-- e nel giro di visite della ricerca clienti. La posizione la calcola il gestionale dall'indirizzo.
alter table public.clients
  add column if not exists address text check (address is null or length(address) <= 300),
  add column if not exists lat double precision check (lat is null or lat between -90 and 90),
  add column if not exists lng double precision check (lng is null or lng between -180 and 180);
