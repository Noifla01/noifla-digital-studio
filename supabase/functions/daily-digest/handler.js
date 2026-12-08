// Email del mattino all'admin: pagamenti in ritardo, pacchetti annuali in scadenza, 36 mesi, attività da richiamare.
// Logica separata da index.ts per poterla provare senza Deno.

const euro = (v) => Number(v).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const day = (v) => new Intl.DateTimeFormat('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${v}T12:00:00Z`));

const STAGE = {
  promemoria: 'manda un promemoria gentile',
  secondo_avviso: 'secondo avviso: scrivigli la data di sospensione',
  da_sospendere: 'sospendi il sito',
  da_chiudere: 'chiudi il contratto e segnalo come scaduto',
};

// d = risultato di bank_digest(); loyalty = righe di loyalty_pending_notifications();
// calls = righe di prospects_followups() (ricerca clienti: chi va richiamato oggi)
export function digestEmail(d, loyalty, adminUrl, calls = []) {
  const overdue = d?.overdue ?? [];
  const ending = d?.packages_ending ?? [];
  const unlinked = d?.unlinked_stripe ?? 0;
  if (!overdue.length && !ending.length && !loyalty.length && !unlinked && !calls.length) return null;

  const lines = ['Le cose da fare oggi, dal gestionale.', ''];
  if (overdue.length) {
    lines.push(`PAGAMENTI IN RITARDO (${overdue.length}) · bonifico: prima di scrivere controlla il conto; Stripe: manda il link per pagare la fattura`);
    for (const r of overdue) {
      lines.push(`• ${r.business_name}: ${euro(r.monthly_rate)}, coperto fino al ${day(r.paid_until)}, ` +
        `${r.days_overdue} ${r.days_overdue === 1 ? 'giorno' : 'giorni'} di ritardo. ` +
        (r.method === 'stripe' ? 'Pagamento Stripe non riuscito. ' : `Bonifico, causale ${r.payment_ref}. `) +
        `Da fare: ${STAGE[r.stage] ?? r.stage}.${r.phone ? ` Tel. ${r.phone}` : ''}`);
    }
    lines.push('');
  }
  if (ending.length) {
    lines.push('PACCHETTI ANNUALI IN SCADENZA · scrivi al cliente di rinnovare il pacchetto o di passare al mensile (link Stripe o bonifico periodico)');
    for (const r of ending) {
      lines.push(`• ${r.business_name}: finisce il ${day(r.ends_at)} (tra ${r.days_left} giorni). Dopo, canone di ${euro(r.monthly_rate)}.` +
        (r.phone ? ` Tel. ${r.phone}` : ''));
    }
    lines.push('');
  }
  if (loyalty.length) {
    lines.push('36 MESI');
    for (const r of loyalty) {
      lines.push(r.loyalty_state === 'da_applicare'
        ? `• ${r.business_name}: ${r.paid_months_count} mensilità pagate. Applica la tariffa ${euro(r.loyalty_rate)} dal gestionale (su Stripe cambia da sola; chi paga con bonifico deve cambiare l'importo).`
        : `• ${r.business_name}: mancano ${r.months_to_loyalty} canoni ai 36 mesi (poi ${euro(r.monthly_rate)} → ${euro(r.loyalty_rate)}).`);
    }
    lines.push('');
  }
  if (unlinked) {
    lines.push(`PAGAMENTI STRIPE NON COLLEGATI (${unlinked}) · arrivati per un cliente Stripe che non è in nessuna scheda: controlla nel gestionale`, '');
  }
  if (calls.length) {
    const today = new Date().toISOString().slice(0, 10);
    lines.push(`DA RICHIAMARE (${calls.length}) · ricerca clienti`);
    for (const r of calls) {
      const late = r.follow_up_on < today ? ` (era per il ${day(r.follow_up_on)})` : '';
      const last = String(r.notes || '').split('\n')[0];
      lines.push(`• ${r.name}${r.category ? ` (${r.category})` : ''}${r.phone ? `: tel. ${r.phone}` : ''}${late}.` +
        (last ? ` Ultima nota: ${last}` : ''));
    }
    lines.push('');
  }
  lines.push(adminUrl ? `Apri il gestionale: ${adminUrl}` : 'Apri il gestionale per i dettagli.');

  const parts = [];
  if (overdue.length) parts.push(overdue.length === 1 ? '1 pagamento in ritardo' : `${overdue.length} pagamenti in ritardo`);
  if (unlinked) parts.push(unlinked === 1 ? '1 pagamento Stripe da collegare' : `${unlinked} pagamenti Stripe da collegare`);
  if (ending.length) parts.push(ending.length === 1 ? '1 pacchetto in scadenza' : `${ending.length} pacchetti in scadenza`);
  if (loyalty.length) parts.push(loyalty.length === 1 ? '1 cliente ai 36 mesi' : `${loyalty.length} clienti ai 36 mesi`);
  if (calls.length) parts.push(calls.length === 1 ? '1 attività da richiamare' : `${calls.length} attività da richiamare`);
  return { subject: `Noifla · ${parts.join(', ')}`, text: lines.join('\n') };
}

// rpc(fn, args) -> dati del database; send({subject, text}) -> invia l'email (null = email non configurate)
export async function runDigest(rpc, send, adminUrl) {
  const tick = await rpc('bank_tick', {});
  const d = await rpc('bank_digest', {});
  const loyalty = (await rpc('loyalty_pending_notifications', {})) || [];
  let calls = [];
  try { calls = (await rpc('prospects_followups', {})) || []; } catch (_) { calls = []; }   // senza la ricerca clienti: niente richiami
  const mail = digestEmail(d, loyalty, adminUrl, calls);
  if (!mail) return { tick, email: 'niente da segnalare' };
  if (!send) return { tick, email: 'email non configurate', subject: mail.subject };
  await send(mail);
  if (loyalty.length) await rpc('mark_loyalty_notified', { p_ids: loyalty.map((r) => r.id) });
  return { tick, email: 'inviata', subject: mail.subject };
}
