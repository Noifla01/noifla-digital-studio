-- Noifla Digital Studio · Ricerca clienti: un'attività che diventa «Cliente» entra da sola in «Clienti e ticket».
--
-- prospect_make_client(id) segna l'attività come «Cliente» e la collega a una scheda del gestionale:
--   - se è già collegata, usa quella;
--   - se nel gestionale c'è già un cliente con lo stesso nome o lo stesso telefono, collega quello (niente doppioni);
--   - altrimenti crea la scheda con nome, telefono e sito (solo se era un sito vecchio) e una nota «Altro»
--     con categoria, indirizzo, link e note della ricerca.
-- La scheda nasce come un «Nuovo cliente» del gestionale: piano, tariffa e pagamento li completi tu.
-- Le attività già segnate «Cliente» prima di questa migrazione vengono aggiunte subito.

create or replace function public._prospect_make_client(p_id uuid)
returns public.prospects
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.prospects;
  cid uuid;
  digits text;
begin
  select * into p from public.prospects where id = p_id for update;
  if p.id is null then raise exception 'attività non trovata'; end if;

  if p.client_id is not null and exists (select 1 from public.clients where id = p.client_id) then
    cid := p.client_id;
  else
    digits := right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 9);
    select c.id into cid from public.clients c
    where lower(trim(c.business_name)) = lower(trim(p.name))
       or (length(digits) >= 8 and right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 9) = digits)
    order by c.created_at
    limit 1;

    if cid is null then
      insert into public.clients (business_name, phone, site_url)
      values (left(trim(p.name), 200), p.phone, case when p.kind = 'sito_vecchio' then p.website end)
      returning id into cid;

      insert into public.client_notes (client_id, kind, body)
      values (cid, 'altro', left(concat_ws(chr(10),
        'Dalla ricerca clienti (' || case p.kind when 'nessun_sito' then 'senza sito' when 'solo_social' then 'solo social'
                                                 else 'sito vecchio' end || ')',
        nullif(p.category, ''),
        nullif(p.address, ''),
        case when coalesce(p.website, '') <> '' then 'Sito o pagina: ' || p.website end,
        case when coalesce(p.maps_url, '') <> '' then 'Google Maps: ' || p.maps_url end,
        case when coalesce(p.notes, '') <> '' then 'Note della ricerca:' || chr(10) || p.notes end
      ), 5000));
    end if;
  end if;

  update public.prospects set client_id = cid, status = 'cliente', follow_up_on = null,
    contacted_at = coalesce(contacted_at, now())
  where id = p_id
  returning * into p;
  return p;
end;
$$;

revoke all on function public._prospect_make_client(uuid) from public, anon, authenticated;

create or replace function public.prospect_make_client(p_id uuid)
returns public.prospects
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'non autorizzato' using errcode = '42501'; end if;
  return public._prospect_make_client(p_id);
end;
$$;

revoke all on function public.prospect_make_client(uuid) from public, anon;
grant execute on function public.prospect_make_client(uuid) to authenticated;

-- le attività già segnate «Cliente» ma senza scheda nel gestionale
do $$
declare r record;
begin
  for r in select id from public.prospects where status = 'cliente' and client_id is null loop
    perform public._prospect_make_client(r.id);
  end loop;
end;
$$;
