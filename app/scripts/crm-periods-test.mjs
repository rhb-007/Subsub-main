// The windows the CRM dashboard and Reports are read over, and the money in
// them. Pure rules in shared/crmsales.js.
import { PERIODS, periodRange, periodStats, inPeriod, periodMonths } from "../shared/crmsales.js";
let pass = 0, fail = 0;
const ck = (name, ok, detail = "") => { if (ok) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name}  -- ${detail}`); } };
const today = "2026-12-02"; // a Wednesday
const r = (id, c) => JSON.stringify(periodRange(id, today, c));
ck("seven windows, in order", PERIODS.map((p) => p.id).join() === "day,week,mtd,ytd,lastyear,all,custom");
ck("today is one day", r("day") === JSON.stringify({ from: today, to: today }), r("day"));
ck("the week starts Monday", r("week") === JSON.stringify({ from: "2026-11-30", to: today }), r("week"));
ck("this month", r("mtd") === JSON.stringify({ from: "2026-12-01", to: today }));
ck("this year", r("ytd") === JSON.stringify({ from: "2026-01-01", to: today }));
ck("last year is the whole of it", r("lastyear") === JSON.stringify({ from: "2025-01-01", to: "2025-12-31" }));
ck("all time is open at both ends", r("all") === JSON.stringify({ from: null, to: null }));
ck("a custom range typed backwards is turned round", r("custom", { from: "2026-11-30", to: "2026-11-01" }) === JSON.stringify({ from: "2026-11-01", to: "2026-11-30" }));
ck("a custom box left empty is today", r("custom", { from: "", to: "bad" }) === JSON.stringify({ from: today, to: today }));

const leads = [{ createdAt: "2026-12-01 10:00:00" }, { createdAt: "2026-06-01 10:00:00" }, { createdAt: "2025-03-01 10:00:00" }];
const appts = [
  { status: "sold", createdAt: "2026-10-01 09:00:00", statusAt: "2026-12-02T01:00:00Z", deal: { amountCents: 2200000 } },
  { status: "sold", createdAt: "2026-11-02 09:00:00", statusAt: "2026-11-20 10:00:00" },
  { status: "lost", createdAt: "2026-12-01 09:00:00", statusAt: "2026-12-01 15:00:00" },
  { status: "booked", createdAt: "2026-12-01 09:00:00" },
  { status: "cancelled", createdAt: "2026-12-01 09:00:00" },
  { status: "sold", createdAt: "2025-02-01 09:00:00", statusAt: "2025-05-01 10:00:00", deal: { amountCents: 500000 } },
];
const mtd = periodStats({ leads, appointments: appts, range: periodRange("mtd", today) });
ck("revenue is what was sold in the window, on the day it sold", mtd.revenueCents === 2200000 && mtd.sold === 1, JSON.stringify(mtd));
ck("a sale counts by the day it sold, not the day it was booked", periodStats({ leads, appointments: appts, range: periodRange("custom", today, { from: "2026-10-01", to: "2026-10-31" }) }).sold === 0);
ck("a cancelled estimate is not booked", mtd.booked === 2, mtd.booked);
ck("close rate over the window", mtd.closeRate === 50, mtd.closeRate);
ck("new leads in the window", mtd.newLeads === 1);
const ytd = periodStats({ leads, appointments: appts, range: periodRange("ytd", today) });
ck("a sale with no amount is counted and named, not valued", ytd.sold === 2 && ytd.unpricedSold === 1 && ytd.averageSaleCents === 2200000, JSON.stringify(ytd));
const ly = periodStats({ leads, appointments: appts, range: periodRange("lastyear", today) });
ck("last year has its own revenue", ly.revenueCents === 500000 && ly.newLeads === 1, JSON.stringify(ly));
const all = periodStats({ leads, appointments: appts, range: periodRange("all", today) });
ck("all time is everything", all.revenueCents === 2700000 && all.sold === 3 && all.newLeads === 3);
const w = inPeriod({ leads, appointments: appts, range: periodRange("mtd", today) });
ck("Reports gets the window's own rows", w.leads.length === 1 && w.appointments.length === 4, `${w.leads.length} ${w.appointments.length}`);
ck("all time hands everything through", inPeriod({ leads, appointments: appts, range: { from: null, to: null } }).appointments === appts);
ck("the month chart spans the window", periodMonths(periodRange("lastyear", today), today) === 12 && periodMonths(periodRange("mtd", today), today) === 1);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
