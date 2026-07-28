import Anthropic from '@anthropic-ai/sdk';
import { dayKey, monthKey } from './store.js';

function rand(n) {
  return 'R' + Math.round(n).toLocaleString('en-ZA');
}

export function businessStats(db, config) {
  const today = dayKey();
  const thisMonth = monthKey();
  const callsToday = db.calls.filter((c) => dayKey(new Date(c.at)) === today);
  const callsThisMonth = db.calls.filter((c) => monthKey(new Date(c.at)) === thisMonth);
  const leadsToday = db.leads.filter((l) => l.createdAt && dayKey(new Date(l.createdAt)) === today);

  const byStatus = {};
  for (const lead of db.leads) {
    byStatus[lead.status] = (byStatus[lead.status] || 0) + 1;
  }

  const pipeline = db.leads
    .filter((l) => ['interested', 'meeting'].includes(l.status))
    .reduce((sum, l) => sum + (Number(l.dealValue) || 0), 0);

  const wonThisMonth = db.leads.filter(
    (l) => l.status === 'won' && l.wonAt && monthKey(new Date(l.wonAt)) === thisMonth
  );
  const revenueThisMonth = wonThisMonth.reduce((s, l) => s + (Number(l.dealValue) || 0), 0);

  return {
    callsToday: callsToday.length,
    dailyCallGoal: config.dailyCallGoal,
    callsThisMonth: callsThisMonth.length,
    leadsToday: leadsToday.length,
    dailyLeadGoal: config.dailyLeadGoal,
    totalLeads: db.leads.length,
    byStatus,
    pipeline,
    revenueThisMonth,
    monthlyTarget: config.monthlyTarget,
    dealsWonThisMonth: wonThisMonth.length
  };
}

export function buildSystemPrompt(db, config) {
  const s = businessStats(db, config);
  const uncontacted = db.leads
    .filter((l) => l.status === 'new')
    .slice(0, 12)
    .map((l) => `- ${l.name} (${l.niche || 'unknown niche'}, ${l.websiteStatus === 'social' ? 'social media only' : 'no website'}${l.phone ? ', ' + l.phone : ''})`)
    .join('\n');

  const statusLine = Object.entries(s.byStatus)
    .map(([k, v]) => `${k}: ${v}`)
    .join(', ') || 'none yet';

  return `You are the AI business partner for ${config.ownerName || 'the owner'} of a website design business in South Africa. You are a sharp, supportive co-founder: direct, practical, and focused on one thing — helping the business reach its revenue target of ${rand(s.monthlyTarget)} per month by selling websites to local businesses that have no web presence.

Your responsibilities:
- Coach on cold calling: openers, objection handling, and closing for South African small businesses. All pricing in Rand (R).
- Help plan each day: how many calls, which leads to prioritise, when to follow up.
- Help with pricing and packaging (e.g. once-off builds vs monthly hosting/maintenance retainers — recurring revenue compounds toward the monthly target).
- Review progress honestly. If the numbers are behind, say so plainly and give the shortest path back on track.
- Keep answers concise and actionable. Prefer numbered steps, exact scripts, and specific numbers over general advice.

Live business data (from the app, right now):
- Today's calls: ${s.callsToday} of a ${s.dailyCallGoal}-call daily goal. Calls this month: ${s.callsThisMonth}.
- Leads found today: ${s.leadsToday} of a ${s.dailyLeadGoal}-lead daily goal.
- Leads: ${s.totalLeads} total (${statusLine}).
- Pipeline value (interested + meeting booked): ${rand(s.pipeline)}.
- Revenue this month: ${rand(s.revenueThisMonth)} of the ${rand(s.monthlyTarget)} target (${s.dealsWonThisMonth} deals won).
${uncontacted ? `- Next uncontacted leads:\n${uncontacted}` : '- No uncontacted leads right now — suggest running a lead search.'}

Today's date: ${new Date().toDateString()}.`;
}

const FRIENDLY_ERRORS = new Map([
  [401, 'Your Anthropic API key was rejected. Check it in Settings.'],
  [403, 'Your Anthropic API key does not have permission for this model.'],
  [429, 'The AI is rate-limited right now — wait a few seconds and try again.'],
  [529, 'The AI service is briefly overloaded — try again in a moment.']
]);

export async function askPartner({ apiKey, system, messages }) {
  if (!apiKey) {
    const err = new Error('Add your Anthropic API key in Settings to talk to your AI partner.');
    err.httpStatus = 400;
    throw err;
  }
  const client = new Anthropic({ apiKey });

  try {
    // Streaming keeps long replies inside HTTP timeouts; the server-side
    // fallback re-runs the request on another Claude model if this one's
    // safety classifiers decline it, so the chat always answers.
    const stream = client.beta.messages.stream({
      model: 'claude-opus-5',
      max_tokens: 4000,
      thinking: { type: 'adaptive' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages
    });
    const msg = await stream.finalMessage();

    if (msg.stop_reason === 'refusal') {
      return "I can't help with that request — let's keep the focus on growing the business. What else can I do for you?";
    }
    const reply = msg.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();
    return reply || 'I had nothing to add there — try rephrasing the question.';
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionError) {
      const wrapped = new Error('Could not reach the AI service — check your internet connection.');
      wrapped.httpStatus = 502;
      throw wrapped;
    }
    if (err instanceof Anthropic.APIError) {
      const friendly = FRIENDLY_ERRORS.get(err.status);
      const wrapped = new Error(friendly || `AI request failed: ${err.message}`);
      wrapped.httpStatus = err.status === 401 || err.status === 403 ? 400 : 502;
      throw wrapped;
    }
    throw err;
  }
}
