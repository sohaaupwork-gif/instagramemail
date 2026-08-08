# Instagram Username Enricher

Independent Apify Actor for enriching Instagram usernames/profile URLs without calling paid coworker Actors.

## Output

- Full Name
- Followers
- Bio
- Email
- Country
- Language
- Website
- Profile
- Username
- Status

## Email lookup

1. Public email exposed in Instagram profile data.
2. Email visibly written in profile biography.
3. Optional scan of the public website linked from the Instagram profile.
4. If no public email is found, Email remains blank.

## Cost strategy

- HTTP requests only by default.
- No Playwright/Chrome browser.
- No paid enrichment API.
- No other Apify Actor calls.
- Apify Proxy is optional and OFF by default.
- Website scan is capped by `websitePagesToCheck`.

## Reliability note

Instagram's public web interfaces can change and may rate-limit cloud IPs. If many rows return `RATE_LIMITED` or HTTP 401/403/429, enable Apify Proxy and lower concurrency.

## Suggested first test

Use 10-20 usernames with:
- maxConcurrency: 5
- findEmailOnWebsite: true
- websitePagesToCheck: 3
- onlyWithEmail: false
- useApifyProxy: false

Then scale to concurrency 8-15 if results are stable.
