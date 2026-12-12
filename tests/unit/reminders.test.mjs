// node --experimental-strip-types tests/unit/reminders.test.mjs
import fs from 'node:fs';
import { ALERT_KINDS, alertOn } from '../../src/lib/alerts.ts';
import { REMIND_CHOICES, REMIND_HOURS, favouriteError, favouriteTitle, isRemindHours, remindLabel, reminderTitle } from '../../src/lib/reminders.ts';

let pass = 0, fail = 0;
const ok = (name, cond, detail = '') => { if (cond) pass++; else { fail++; console.log('FAIL', name, detail); } };
const sql = fs.readFileSync(new URL('../../supabase/migrations/20261211000054_reminders_favourite_sellers.sql', import.meta.url), 'utf8');

ok('reminders: 1, 12 or 24 hours, as Trade Me offers them', REMIND_HOURS.join() === '1,12,24' && REMIND_CHOICES.length === 4 && REMIND_CHOICES[0][0] === null);
ok('reminders: only those hours', isRemindHours(12) && !isRemindHours(6) && !isRemindHours('12') && !isRemindHours(null));
ok('reminders: labels', remindLabel(1) === '1 hour before' && remindLabel(24) === '24 hours before' && remindLabel(null) === 'No reminder' && remindLabel(7) === 'No reminder');
ok('reminders: titles', reminderTitle(24, 'HiLux') === 'Closing within 24 hours: HiLux' && reminderTitle(12, 'HiLux') === 'Closing within 12 hours: HiLux' && reminderTitle(1, 'HiLux') === 'Closing within the hour: HiLux');
for (const lead of ['Closing within 24 hours: ', 'Closing within 12 hours: ', 'Closing within the hour: ']) {
  ok(`reminders: the database says "${lead.trim()}" word for word`, sql.includes(`'${lead}'`));
}
ok('reminders: the database keeps the same three choices', /check \(remind_hours in \(1, 12, 24\)\)/.test(sql) && /check \(remind_default in \(1, 12, 24\)\)/.test(sql));
ok('favourites: the alert names the seller', favouriteTitle('tia_trades') === 'tia_trades listed something new' && sql.includes("v_name || ' listed something new'"));
ok('favourites: at most once a day per seller', /favourite_seller_alerts \(user_id, seller_id, day\)/.test(sql) && /on conflict do nothing returning user_id/.test(sql));
ok('favourites: only marketplace listings', sql.includes("coalesce(new.fees ->> 'pay_mode', '') <> 'direct'"));
ok('favourites: errors in words', favouriteError('ERROR: own_account') !== favouriteError('no_such_member') && /500/.test(favouriteError('too_many_favourites')));

// alerts: what a member gets for a kind they haven't set matches the database's defaults
const scale = fs.readFileSync(new URL('../../supabase/migrations/20260928000004_scale.sql', import.meta.url), 'utf8');
ok('alerts: an unset kind emails and doesn\'t text (queue_notice_many)', scale.includes(`'{"sms":false,"email":true}'::jsonb`) && alertOn({}, 'question', 'email') && !alertOn({}, 'question', 'sms'));
ok('alerts: an unset kind pushes; news only when chosen', alertOn({}, 'favourites', 'push') && !alertOn({}, 'marketing', 'push') && !alertOn({}, 'marketing', 'email'));
ok('alerts: what the member set wins', !alertOn({ favourites: { email: false } }, 'favourites', 'email') && alertOn({ ending: { sms: true } }, 'ending', 'sms'));
ok('alerts: favourite sellers are a kind members choose', ALERT_KINDS.includes('favourites') && ALERT_KINDS.includes('question'));
const route = fs.readFileSync(new URL('../../src/app/api/notify-settings/route.ts', import.meta.url), 'utf8');
ok('alerts: the settings route keeps every kind', route.includes('ALERT_KINDS'));

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
