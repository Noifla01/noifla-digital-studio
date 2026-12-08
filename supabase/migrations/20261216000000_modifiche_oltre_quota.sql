-- Noifla · modifiche oltre quelle incluse (prova completa del gestionale, dicembre 2026)
--
-- Con il Piano Completo, quando il cliente ha già usato le modifiche incluse del periodo,
-- una nuova «Modifica» dall'area clienti nasce come «Extra / preventivo» invece che come
-- «Modifica inclusa» (prima il contatore andava a 4/3). L'area clienti lo dice già al cliente
-- prima dell'invio; dal gestionale la categoria si può sempre cambiare a mano.

create or replace function public.client_portal_create_ticket(p_token text, p_kind text, p_title text, p_description text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid := public.portal_client_id(p_token);
  v_client public.clients;
  v_title  text := trim(coalesce(p_title, ''));
  v_desc   text := nullif(trim(coalesce(p_description, '')), '');
  v_cat    public.ticket_category;
  v_recent int;
  v_used   int;
  v_quota  int;
begin
  select * into v_client from public.clients where id = v_id;
  if v_client.subscription_status = 'scaduto' then
    raise exception 'abbonamento non attivo: contattaci direttamente' using errcode = 'P0001';
  end if;
  if length(v_title) < 3 or length(v_title) > 120 then
    raise exception 'il titolo deve avere tra 3 e 120 caratteri' using errcode = '22023';
  end if;
  if v_desc is not null and length(v_desc) > 4000 then
    raise exception 'la descrizione può avere al massimo 4000 caratteri' using errcode = '22023';
  end if;

  -- freno contro invii ripetuti: massimo 5 richieste nelle ultime 24 ore
  select count(*) into v_recent from public.tickets
   where client_id = v_id and source = 'cliente' and created_at > now() - interval '24 hours';
  if v_recent >= 5 then
    raise exception 'hai già inviato 5 richieste nelle ultime 24 ore: scrivici su WhatsApp se è urgente' using errcode = 'P0001';
  end if;

  -- modifiche incluse già usate nel periodo (stesso conto che vede il cliente)
  select o.changes_used_this_month, o.changes_quota into v_used, v_quota
    from public.client_overview o where o.id = v_id;

  v_cat := case p_kind
    when 'modifica' then
      case when v_client.plan = 'piano_completo' and coalesce(v_used, 0) < coalesce(v_quota, 0)
           then 'modifica_inclusa' else 'extra_preventivo' end
    when 'nuova_funzionalita' then 'extra_preventivo'
    when 'assistenza' then 'bug_assistenza'
  end::public.ticket_category;
  if v_cat is null then raise exception 'tipo di richiesta non valido' using errcode = '22023'; end if;

  insert into public.tickets (client_id, title, description, category, source)
  values (v_id, v_title, v_desc, v_cat, 'cliente');

  return public.client_portal(p_token);
end $$;
