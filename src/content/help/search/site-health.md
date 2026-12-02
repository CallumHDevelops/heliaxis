---
title: The Site health page
summary: Whether our key pages are in Google's index, the sitemap, orphan pages, canonicals, structured data, page speed, crawler access, and the weekly title and description suggestions.
order: 90
keywords: site health, technical SEO, index, indexed, not indexed, URL inspection, sitemap, orphan pages, canonical, schema, structured data, JSON-LD, lighthouse, page speed, crawlers, robots.txt, llms.txt, audit, meta tags, title, description, approve change
where: Search › Site health
path: /admin/search/health
access: search
---
A page can only rank if Google can find, read and index it. **Site health** checks that.

## Index check (daily)

Up to 50 key pages (the home page, the pages with the most Search Console impressions, pages published from Search, then the sitemap) are checked with Google's own URL Inspection each day. A key page that isn't indexed raises an item in **Needs you**; it closes by itself once Google indexes it. Sign-in, admin and personal pages are never checked.

## The weekly checks (Monday)

- **Sitemap:** every published website page and blog post is in the sitemap, and Search Console reads it without errors.
- **Orphan pages:** pages nothing on our site links to.
- **Canonicals:** pages pointing Google at the wrong address.
- **Structured data:** the schema on key pages is valid (LocalBusiness, Organization, Service, BreadcrumbList, Article). FAQ markup is no longer scored: Google stopped showing FAQ results in May 2026.
- **Page speed** on phones (Lighthouse) for key pages, monthly.
- **Crawler access** for search engines and AI assistants; **llms.txt** is a low-priority note only.

## Title and description suggestions

The weekly site audit suggests better titles and descriptions. **Approve** puts one live (you can edit it first); **Dismiss** drops it. Waiting suggestions also show in **Needs you**.
