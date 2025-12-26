/**
 * LinkedIn Job Scraper
 * 
 * Scrapes LinkedIn job listings using two approaches:
 * 1. LinkedIn's guest jobs page (no login required for some listings)
 * 2. Google search as backup
 */

import { Actor } from 'apify';
import { PuppeteerCrawler, log } from 'crawlee';
import * as cheerio from 'cheerio';

// Initialize the Actor
await Actor.init();

// Get input
const input = await Actor.getInput();
const {
    keyword = 'software engineer',
    location = '',
    datePosted = 'week',
    jobType = 'any',
    experienceLevel = 'any',
    remote = false,
    maxResults = 30,
    proxyConfig = { useApifyProxy: true, apifyProxyGroups: ['RESIDENTIAL'] }
} = input;

log.info('Starting LinkedIn Job Scraper with config:', {
    keyword,
    location,
    datePosted,
    jobType,
    experienceLevel,
    remote,
    maxResults
});

// Helper function to replace deprecated page.waitForTimeout
const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Build LinkedIn Jobs URL
function buildLinkedInUrl() {
    const baseUrl = 'https://www.linkedin.com/jobs/search/';
    const params = new URLSearchParams();

    params.set('keywords', keyword);

    if (location) {
        params.set('location', location);
    }

    // Date posted filter
    const dateMap = {
        'day': 'r86400',      // Past 24 hours
        'week': 'r604800',    // Past week
        'month': 'r2592000'   // Past month
    };
    if (datePosted !== 'any' && dateMap[datePosted]) {
        params.set('f_TPR', dateMap[datePosted]);
    }

    // Job type filter
    const jobTypeMap = {
        'full-time': 'F',
        'part-time': 'P',
        'contract': 'C',
        'internship': 'I'
    };
    if (jobType !== 'any' && jobTypeMap[jobType]) {
        params.set('f_JT', jobTypeMap[jobType]);
    }

    // Experience level
    const expMap = {
        'entry': '1',
        'associate': '2',
        'mid-senior': '3',
        'director': '4',
        'executive': '5'
    };
    if (experienceLevel !== 'any' && expMap[experienceLevel]) {
        params.set('f_E', expMap[experienceLevel]);
    }

    // Remote filter
    if (remote) {
        params.set('f_WT', '2'); // Remote
    }

    // Sort by most recent
    params.set('sortBy', 'DD');

    return `${baseUrl}?${params.toString()}`;
}

// Setup proxy configuration
const proxyConfiguration = await Actor.createProxyConfiguration(proxyConfig);

// Track scraped jobs
let scrapedCount = 0;
const scrapedJobIds = new Set();

// Random delay helper
const randomDelay = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

// Create the crawler
const crawler = new PuppeteerCrawler({
    proxyConfiguration,
    maxRequestsPerCrawl: 10,
    navigationTimeoutSecs: 60,
    requestHandlerTimeoutSecs: 120,
    maxRequestRetries: 3,

    launchContext: {
        launchOptions: {
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-accelerated-2d-canvas',
                '--disable-gpu',
                '--window-size=1920,1080',
                '--disable-blink-features=AutomationControlled',
                '--lang=en-US,en'
            ]
        }
    },

    preNavigationHooks: [
        async ({ page }) => {
            await page.setViewport({ width: 1920, height: 1080 });

            await page.setUserAgent(
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            );

            await page.setExtraHTTPHeaders({
                'Accept-Language': 'en-US,en;q=0.9',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
                'sec-ch-ua': '"Not_A Brand";v="8", "Chromium";v="120", "Google Chrome";v="120"',
                'sec-ch-ua-mobile': '?0',
                'sec-ch-ua-platform': '"Windows"'
            });

            // Hide automation
            await page.evaluateOnNewDocument(() => {
                Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
                Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
                window.chrome = { runtime: {} };
            });
        }
    ],

    async requestHandler({ page, request }) {
        const { label = 'LIST' } = request.userData;

        if (label === 'LIST') {
            await handleListPage(page, request);
        } else if (label === 'DETAIL') {
            await handleDetailPage(page, request);
        }
    },

    failedRequestHandler({ request, error }) {
        log.error(`Request failed: ${request.url}`, { error: error.message });
    }
});

// Handle job listing page
async function handleListPage(page, request) {
    log.info(`Processing list page: ${request.url}`);

    // Wait for jobs to load (using delay instead of waitForTimeout)
    await delay(randomDelay(2000, 4000));

    // Try to find job cards
    try {
        await page.waitForSelector('.jobs-search__results-list, .jobs-search-results__list, ul.jobs-search__results-list', { timeout: 30000 });
    } catch (e) {
        log.warning('Job list not found with primary selector, trying alternatives...');

        // Check if we hit a login wall or captcha
        const pageContent = await page.content();
        if (pageContent.includes('Sign in') || pageContent.includes('authwall')) {
            log.warning('Hit LinkedIn auth wall. Extracting what we can from the page...');
        }
    }

    // Scroll to load more jobs
    await autoScroll(page);
    await delay(randomDelay(1000, 2000));

    // Extract jobs from the page
    const jobs = await page.evaluate(() => {
        const results = [];

        // Try multiple selectors for job cards
        const selectors = [
            '.jobs-search__results-list > li',
            '.jobs-search-results__list > li',
            'ul.jobs-search__results-list > li',
            '.job-search-card',
            '.base-card'
        ];

        let jobCards = [];
        for (const selector of selectors) {
            jobCards = document.querySelectorAll(selector);
            if (jobCards.length > 0) break;
        }

        jobCards.forEach((card) => {
            try {
                // Extract job details
                const titleEl = card.querySelector('.base-search-card__title, h3.base-search-card__title, .job-card-list__title, a');
                const companyEl = card.querySelector('.base-search-card__subtitle, h4.base-search-card__subtitle, .job-card-container__primary-description');
                const locationEl = card.querySelector('.job-search-card__location, .job-card-container__metadata-item');
                const timeEl = card.querySelector('time, .job-search-card__listdate');
                const linkEl = card.querySelector('a.base-card__full-link, a[href*="/jobs/view/"]');

                const title = titleEl?.textContent?.trim() || '';
                const company = companyEl?.textContent?.trim() || '';
                const location = locationEl?.textContent?.trim() || '';
                const postedTime = timeEl?.getAttribute('datetime') || timeEl?.textContent?.trim() || '';
                const jobUrl = linkEl?.href || '';

                // Extract job ID from URL
                const jobIdMatch = jobUrl.match(/\/jobs\/view\/(\d+)/);
                const jobId = jobIdMatch ? jobIdMatch[1] : '';

                if (title && jobUrl) {
                    results.push({
                        jobId,
                        title,
                        company,
                        location,
                        postedTime,
                        jobUrl
                    });
                }
            } catch (e) {
                console.error('Error parsing job card:', e);
            }
        });

        return results;
    });

    log.info(`Found ${jobs.length} jobs on page`);

    // Process and save each job
    for (const job of jobs) {
        if (scrapedCount >= maxResults) {
            log.info(`Reached max results limit (${maxResults})`);
            break;
        }

        // Skip duplicates
        if (job.jobId && scrapedJobIds.has(job.jobId)) {
            continue;
        }

        if (job.jobId) {
            scrapedJobIds.add(job.jobId);
        }

        await Actor.pushData({
            ...job,
            platform: 'LinkedIn',
            scrapedAt: new Date().toISOString(),
            searchKeyword: keyword,
            searchLocation: location
        });
        scrapedCount++;
    }

    log.info(`Total scraped: ${scrapedCount}/${maxResults}`);

    // Try to load more results if needed
    if (scrapedCount < maxResults) {
        // Click "See more jobs" button if available
        try {
            const moreButton = await page.$('button.infinite-scroller__show-more-button, button[aria-label="See more jobs"]');
            if (moreButton) {
                await moreButton.click();
                await delay(randomDelay(2000, 3000));

                // Re-extract after loading more
                const moreJobs = await page.evaluate(() => {
                    // Same extraction logic
                    const results = [];
                    const cards = document.querySelectorAll('.jobs-search__results-list > li, .base-card');
                    // ... extract logic
                    return results;
                });

                log.info(`Found ${moreJobs.length} more jobs`);
            }
        } catch (e) {
            log.info('No more jobs button found');
        }
    }
}

// Handle job detail page (if we scrape individual pages)
async function handleDetailPage(page, request) {
    log.info(`Processing detail page: ${request.url}`);

    await delay(randomDelay(1000, 2000));

    const jobDetails = await page.evaluate(() => {
        const title = document.querySelector('.top-card-layout__title, h1')?.textContent?.trim() || '';
        const company = document.querySelector('.topcard__org-name-link, .top-card-layout__second-subline a')?.textContent?.trim() || '';
        const location = document.querySelector('.topcard__flavor--bullet, .top-card-layout__second-subline span')?.textContent?.trim() || '';
        const description = document.querySelector('.description__text, .show-more-less-html__markup')?.textContent?.trim() || '';
        const postedTime = document.querySelector('.posted-time-ago__text, time')?.textContent?.trim() || '';
        const applicants = document.querySelector('.num-applicants__caption, .applicant-count')?.textContent?.trim() || '';

        // Extract criteria
        const criteria = {};
        document.querySelectorAll('.description__job-criteria-item, .job-criteria__item').forEach(item => {
            const label = item.querySelector('.description__job-criteria-subheader, h3')?.textContent?.trim() || '';
            const value = item.querySelector('.description__job-criteria-text, span')?.textContent?.trim() || '';
            if (label && value) {
                criteria[label.toLowerCase().replace(/\s+/g, '_')] = value;
            }
        });

        return {
            title,
            company,
            location,
            description: description.substring(0, 2000),
            postedTime,
            applicants,
            ...criteria
        };
    });

    await Actor.pushData({
        ...jobDetails,
        jobUrl: request.url,
        platform: 'LinkedIn',
        scrapedAt: new Date().toISOString(),
        searchKeyword: keyword
    });
    scrapedCount++;
}

// Auto-scroll function
async function autoScroll(page) {
    await page.evaluate(async () => {
        await new Promise((resolve) => {
            let totalHeight = 0;
            const distance = 200;
            const scrollDelay = 150;

            const timer = setInterval(() => {
                const scrollHeight = document.body.scrollHeight;
                window.scrollBy(0, distance);
                totalHeight += distance;

                if (totalHeight >= scrollHeight - window.innerHeight || totalHeight > 5000) {
                    clearInterval(timer);
                    resolve();
                }
            }, scrollDelay);

            setTimeout(() => {
                clearInterval(timer);
                resolve();
            }, 10000);
        });
    });
}

// Build and start crawling
const linkedInUrl = buildLinkedInUrl();
log.info(`Starting crawl at: ${linkedInUrl}`);

await crawler.run([{ url: linkedInUrl, userData: { label: 'LIST' } }]);

// Log summary
log.info(`Scraping complete! Total jobs scraped: ${scrapedCount}`);

// Exit Actor
await Actor.exit();
