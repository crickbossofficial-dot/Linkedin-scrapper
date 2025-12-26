# LinkedIn Job Scraper (via Guest Access)

Scrapes LinkedIn job listings using the public guest jobs view (no login required for basic listings).

## Features

- 🔍 Search by keyword and location
- 📅 Filter by date posted
- 💼 Filter by job type (full-time, part-time, contract, internship)
- 📊 Filter by experience level
- 🏠 Remote jobs filter
- 🔒 Stealth mode with residential proxies

## How it Works

1. Uses LinkedIn's public job search page (no login required)
2. Applies stealth techniques to avoid detection
3. Extracts job details from the listing cards
4. Respects rate limits with human-like delays

## Input Parameters

| Parameter | Type | Description | Default |
|-----------|------|-------------|---------|
| keyword | string | Job title or keyword | "software engineer" |
| location | string | Job location | "" |
| datePosted | string | "any", "day", "week", "month" | "week" |
| jobType | string | "any", "full-time", "part-time", "contract", "internship" | "any" |
| experienceLevel | string | "any", "entry", "associate", "mid-senior", "director", "executive" | "any" |
| remote | boolean | Show only remote jobs | false |
| maxResults | number | Maximum jobs to scrape | 30 |

## Output Data

Each job includes:
- Job ID, title, company, location
- Job URL (direct link to LinkedIn)
- Posted time
- Search metadata

## Example Input

```json
{
  "keyword": "python developer",
  "location": "Remote",
  "datePosted": "week",
  "jobType": "full-time",
  "remote": true,
  "maxResults": 20
}
```

## Limitations

- LinkedIn limits guest access, so some listings may not be available
- For full access, you would need authenticated scraping (higher risk)
- Results are limited compared to logged-in users

## Tips

1. Use residential proxies for better success rate
2. Keep `maxResults` reasonable (under 50) to avoid detection
3. Add delays between runs
