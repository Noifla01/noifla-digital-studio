-- Noifla Digital Studio · metodi di pagamento: bonifico ordinario e istantaneo, sito in regalo.
--
-- payment_method
--   stripe     carta o addebito SEPA
--   bonifico   bonifico; il tipo è in transfer_kind:
--                periodico   parte da solo ogni mese (la formula mensile)
--                ordinario   lo fa il cliente ogni volta (es. pacchetto annuale)
--                istantaneo  come l'ordinario, ma arriva in pochi secondi
--              Per i controlli è sempre un bonifico: stessa causale, stessa copertura, stessi avvisi di ritardo,
--              pacchetto annuale registrato con il bonifico unico.
--   regalo     sito regalato (amici): nessun canone, nessun pagamento, nessun avviso
--   (vuoto)    da scegliere (clienti arrivati dalla ricerca clienti)

alter table public.clients
  add column if not exists transfer_kind text check (transfer_kind in ('periodico', 'ordinario', 'istantaneo'));

update public.clients set transfer_kind = 'periodico' where payment_method = 'bonifico' and transfer_kind is null;

-- il controllo sul metodo accetta anche «regalo»
do $$
declare k text;
begin
  for k in select conname from pg_constraint
            where conrelid = 'public.clients'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) like '%payment_method%' loop
    execute format('alter table public.clients drop constraint %I', k);
  end loop;
end $$;

alter table public.clients add constraint clients_payment_method_check
  check (payment_method in ('stripe', 'bonifico', 'regalo'));
