# 🛰️ SiteScout — your AI lead-generation business partner

SiteScout is a local web app built for a website-design business with one job:
**get you to R30,000/month**. It does that four ways:

| Feature | What it does |
|---|---|
| **Find leads** | Scans Google Maps for any niche + location you type (e.g. "plumbers in Durban") and instantly flags businesses with **no website** or **social media only** — your hottest prospects. Up to 60 businesses per scan, in a few seconds. |
| **Call tracker** | Logs every call you make with an outcome. Shows today's count against your daily goal and a 14-day activity chart, so you always know if you're doing the work. |
| **Pipeline & revenue** | Track each lead from *New → Called → Interested → Meeting → Won*. Add deal values and watch the dashboard fill your monthly progress bar toward R30,000. |
| **AI partner** | A built-in chat with Claude that sees your live numbers — calls, leads, pipeline, revenue — and coaches you: cold-call scripts, pricing in Rand, daily plans, honest progress reviews. |

Everything is stored on your own computer in `data/` — no accounts, no cloud.

---

## Quick start

You need [Node.js](https://nodejs.org) 18 or newer.

```bash
cd lead-agent
npm install
npm start
```

Then open **http://localhost:3000** in your browser and go to **Settings** to add
your two API keys (the app walks you through it):

1. **Google Maps API key** — powers lead search.
   - Create a project at [console.cloud.google.com](https://console.cloud.google.com)
   - Enable the **Places API (New)**
   - Add billing (Google includes a monthly free allowance that comfortably covers
     daily prospecting; set a budget alert for peace of mind)
   - Create an API key under *Credentials*
2. **Anthropic API key** — powers the AI partner.
   - Create a key at [platform.claude.com](https://platform.claude.com) and add a small credit balance.

Keys are saved to `lead-agent/data/config.json` on your machine (git-ignored) and
are only ever sent directly to Google and Anthropic. You can also supply them as
environment variables instead: `GOOGLE_MAPS_API_KEY` and `ANTHROPIC_API_KEY`.

The server listens on `127.0.0.1` (your machine only) by default.

---

## The daily workflow

1. **Morning** — open the dashboard. It tells you exactly what to do next.
2. **Find leads** — pick a niche, scan, hit *Save all hot leads*. Accuracy comes
   straight from Google's live business data: if Google has no `website` on file,
   the business has no real web presence. Social-only businesses (Facebook or
   Instagram page only) are flagged separately — they already know they need to
   be online, which makes them the easiest pitch.
3. **Call** — work through *My leads*, logging every call. Outcomes automatically
   move leads through your pipeline (a "Sale closed" logs the win for you).
4. **Ask your partner** — stuck on an objection? Not sure what to charge? Ask the
   AI partner; it answers with your real numbers in front of it.

### The maths to R30,000/month

The AI partner will coach you on this, but as a starting point:

- 6 websites × R5,000 = R30,000, or
- 4 websites × R5,500 + 20 hosting/maintenance clients × R450/month = R31,000
  (recurring revenue means every month starts closer to the target)

At a typical 2–5% cold-call-to-sale rate, ~30 calls a day gets you there. That's
why the default daily call goal is 30 — change it in Settings.

---

## Notes

- **AI model:** the chat uses Claude Opus 5 (`claude-opus-5`) via the official
  Anthropic SDK, with Anthropic's server-side fallback enabled so a declined
  request is automatically retried on another Claude model.
- **Search cost:** each scan is 1–3 Places API requests (20 businesses per
  request). Google's free monthly allowance covers regular daily use.
- **Your data:** `data/db.json` holds leads, calls and chat history;
  `data/config.json` holds keys and targets. Back these up if you reinstall.
- This tool does the finding, tracking and coaching — the R30,000/month comes
  from you making the calls. It will keep you honest about that.
