/**
 * The interactive Search course (HAP Academy › Search and content): what the Search portal does, how to read it, how to decide which
 * pages to write, and how to write, edit, publish and measure them. Same shape as the CMS guide (lib/cms-guide.ts) so the same screen
 * runs it. Facts come from the code of the Search portal (src/app/admin/search, src/lib/search) and its Help articles
 * (src/content/help/search). If a screen, a threshold or the schedule changes, change the lesson that names it.
 */
import { CMS_COURSE, type Course, type GuideLink, type Lesson } from './cms-guide';
import { SEO_LEARN } from './seo-guide-learn';

const H = (slug: string, label: string): GuideLink => ({ label, href: `/admin/help/search/${slug}` });
const S = (path: string, label: string): GuideLink => ({ label, href: `/admin/search${path}` });

export const SEO_CHECKED = 'December 2026';

export const SEO_LESSONS: Lesson[] = [
  {
    id: 'what',
    title: 'What Search does, and the weekly loop',
    minutes: 10,
    goal: 'Explain Search in one breath, find your way round it, and know what happens by itself and what needs a person.',
    read: [
      'Search is where Heliaxis measures how well it shows up on Google and in AI answers, works out which pages to write next, helps write them, and checks whether they brought enquiries. It runs as one weekly loop: measure, look at what the winners do, plan, write, approve and publish, measure again.',
      'Most of it runs by itself on a schedule. The parts that need a person (approving pages, adding real proof, answering reviews) land in Needs you. Nothing is ever published without an admin pressing the button.',
    ],
    table: {
      head: ['Screen', 'The question it answers'],
      rows: [
        ['Overview', 'How are we doing this week against last?'],
        ['Reports', 'What did the frozen weekly and monthly reports say?'],
        ['Rankings', 'Where do we sit on Google for each search we track?'],
        ['Competitors', 'What do the pages and businesses beating us have in common?'],
        ['Plan', 'Which pages should we write or improve next?'],
        ['Content', 'Write them, check them, approve and measure them.'],
        ['Local', 'Where do we show in the map pack?'],
        ['AI answers', 'Do ChatGPT, Gemini, Perplexity and Claude name and cite us?'],
        ['Site health', 'Can our pages be found and indexed at all?'],
        ['Leads', 'Which enquiries did search bring?'],
      ],
    },
    stepsTitle: 'Have a look round',
    steps: [
      { text: 'Open Search. Along the left are the ten screens. At the bottom are Needs you (with a count), Settings and the gold Run now button. Do not press Run now yet: it spends money.', open: S('', 'Open Search') },
      { text: 'In the side panel find the filters: Period, Compare with, Device, Area tier, Town, Service and Intent. Change Period to Last 4 weeks and watch the numbers change.' },
      { text: 'Open Needs you. This is the one inbox for everything waiting on a person: approvals, proof to add, ranking drops, indexing problems. Read the first two items and who each is owned by.', open: S('/needs-you', 'Open Needs you') },
      { text: 'Open Settings and look at Access. Viewers can read. Editors can brief, add proof and draft pages. Admins can spend money, approve and publish. Owners can also change business facts, the budget and access.', open: S('/settings', 'Open Settings') },
      { text: 'Learn the weekly rhythm in the table in the next callout. Phone rankings are posted on Sunday night, reports arrive Monday and Wednesday, and the planner scores on Monday morning.' },
    ],
    callouts: [
      { kind: 'tip', title: 'The week at a glance (UK time)', text: 'Sunday 23:00 phone rankings are posted, results by Monday morning. Daily: Search Console import (05:00), Business Profile import, index checks. Monday: site audit 05:00, health checks, weekly report (provisional) 07:00, opportunity scoring 08:00, weekly auto-draft 09:00. Wednesday 07:00: weekly report final. The 1st of the month: desktop rankings and keyword research. The 3rd: AI answer sampling. First Tuesday: the Monthly Growth Report.' },
      { kind: 'watch', title: 'Search never publishes by itself', text: 'It plans, drafts and checks. A person fills in the real proof, and an admin approves. That is deliberate: Google demotes mass-produced pages with nothing real behind them.' },
      { kind: 'tip', title: 'Where the old SEO dashboard went', text: 'Analytics › SEO and AI report still exists and still updates, but Search is the one to use and learn.' },
    ],
    quiz: [
      {
        q: 'Who can approve and publish a page written by Search?',
        options: ['Any viewer', 'Any editor', 'An admin or the owner', 'Nobody: it publishes itself'],
        answer: 2,
        why: 'Editors can write and add proof, but only an admin or owner approves and publishes.',
      },
      {
        q: 'Where do you look to see everything waiting on a person?',
        options: ['Overview', 'Reports', 'Needs you', 'Site health'],
        answer: 2,
        why: 'Needs you is the single inbox. One open item per cause, and items close themselves when the cause clears.',
      },
    ],
    help: [H('getting-started', 'Getting started with Search'), H('needs-you', 'Needs you')],
  },
  {
    id: 'overview',
    title: 'Reading the Overview',
    minutes: 10,
    goal: 'Read the eight headline tiles and the charts without being fooled by small numbers.',
    read: [
      'The Overview compares this week with last week (or whatever you chose in the side panel) on eight tiles: Organic enquiries, Organic clicks, Impressions, Average position, In the top 3, Visibility, Business Profile actions and AI mention share. Each tile shows the change in numbers and per cent, and a 12-week sparkline.',
      'Green means better, red means worse. For position a lower number is better, so a fall from 9 to 6 is green.',
    ],
    stepsTitle: 'Read it properly',
    steps: [
      { text: 'Open the Overview and set Period to This week and Compare with to the period before. Find each of the eight tiles.', open: S('', 'Open the Overview') },
      { text: 'Find a tile whose percentage change is hidden and labelled small numbers. That happens when last period’s value was under 10: a jump from 2 to 4 is 100% but means almost nothing.' },
      { text: 'Look at the freshness stamp at the top (Search Console data to…, Rankings of…). Search Console runs about two days behind, so the newest days always look low.' },
      { text: 'Find the card Winners and losers. It ranks by places moved times how often the search is made, so a big move on a popular search sits at the top. Out of the top 100 counts as 101.' },
      { text: 'Find Who ranks instead of us and Who is in the map pack. These count installers in the top 10 only, not directories, councils or news sites.' },
      { text: 'Find the Position bands chart. The bands are 1 to 3, 4 to 10, 11 to 20, 21 to 50, 51 to 100 and not found. Moving searches up a band is the real signal of progress.' },
    ],
    callouts: [
      { kind: 'tip', title: 'What Visibility means', text: 'A 0 to 100 score of how much of the available clicks we get across every search we track, if we are where we are. 100 would be first place for everything. It is weighted by how often each search is made, so it moves when popular searches move.' },
      { kind: 'tip', title: 'Organic enquiries', text: 'Counts enquiries whose channel is Google search, Bing search, Business Profile or an AI assistant. Enquiries from ads or direct visits are not in it.' },
      { kind: 'watch', title: 'Some cards still say a feature is coming', text: 'The Recent pages card and the notes on the Business Profile and AI tiles carry placeholder wording. Do not read an empty one as bad news: check the Content, Local and AI answers screens instead.' },
    ],
    quiz: [
      {
        q: 'Average position goes from 9 to 6. Is that good or bad?',
        options: ['Bad: the number went down', 'Good: a lower position number is better', 'Neither: it is too small to matter', 'It cannot be told'],
        answer: 1,
        why: 'Position 1 is the top of Google. Lower is better, so the tile shows green.',
      },
      {
        q: 'A tile shows 100% up but labelled small numbers. What should you do?',
        options: ['Ignore the percentage: last period was under 10, so it is noise', 'Celebrate', 'Run a report', 'Change the period to last year'],
        answer: 0,
        why: 'Percentages on tiny numbers mislead, so the portal hides them.',
      },
    ],
    help: [H('overview', 'The Overview')],
  },
  {
    id: 'rankings',
    title: 'Rankings: where we stand on Google',
    minutes: 12,
    goal: 'Read the rankings table, understand what a dash means, and know when to spend money on a live check.',
    read: [
      'Rankings lists every search we track (the phrase someone types), with where our site sits on Google for it. Phone results are checked weekly and desktop monthly. Position is Google’s organic place from 1 to 100.',
    ],
    table: {
      head: ['You see', 'It means'],
      rows: [
        ['A dash (–) in Position', 'We are not in the top 100 for that search. There is no rank to report.'],
        ['failed', 'The check for that search errored. It is left out of the totals.'],
        ['Change', 'Places moved since the previous run. Up is better.'],
        ['Ranking page', 'Which of our pages Google chose for that search.'],
        ['two pages', 'Two of our pages rank for the same search. They compete with each other (cannibalisation).'],
        ['differs from Search Console', 'Our check and Google’s own 30-day average are more than 10 places apart. Trust neither blindly.'],
        ['Map pack', 'Whether we are among the three businesses shown under the map.'],
        ['AI Overview: cites us / shown', 'Google’s AI answer links to us, or appears without linking to us.'],
        ['Opportunity', 'How many clicks we would gain by reaching number one: how often it is searched times the click share we do not yet have.'],
      ],
    },
    stepsTitle: 'Practise reading it',
    steps: [
      { text: 'Open Rankings and read down the Opportunity column. The searches with the biggest figures are where reaching number one would bring the most.', open: S('/rankings', 'Open Rankings') },
      { text: 'Click any row. The drawer shows the position history over the last 26 runs, the map pack, and the full top 100 with our row highlighted. Look at who sits above us.' },
      { text: 'Find a search with the two pages chip. Write down the two pages. Which one should win? Decide, then leave it for the Plan to fix.' },
      { text: 'Find Untracked wins. These are searches Google says we rank for that we are not tracking. They come from an estimate that can lag by weeks. Click Track on one worth watching.' },
      { text: 'Find the button Check now, about $0.02. It is a live check of one search, once per 24 hours per person and search, and only admins can press it. Do not press it unless you need today’s answer.', adminOnly: true },
    ],
    callouts: [
      { kind: 'tip', title: 'Ranking drop alerts', text: 'For priority 1 searches, Needs you raises an item when we fall five or more places, fall out of the top 100, or leave the map pack. Five is the default and can be changed in Settings › Reports and alerts.' },
      { kind: 'watch', title: 'Rankings move around', text: 'A search can wobble a few places between runs for no reason. Judge a trend over several weeks, not one run.' },
    ],
    quiz: [
      {
        q: 'A tracked search shows a dash for Position. What does that mean?',
        options: ['We are first', 'The check failed', 'We are not in the top 100', 'The page is blocked'],
        answer: 2,
        why: 'No rank is shown when we are outside the top 100. A failed check says failed.',
      },
      {
        q: 'What does the chip two pages warn about?',
        options: ['Two rivals share a rank', 'Two of our own pages rank for the same search and compete', 'We have a duplicate page in the sitemap', 'The search has two spellings'],
        answer: 1,
        why: 'That is cannibalisation. One page should be the clear winner, so the planner treats it as an improve job.',
      },
    ],
    help: [H('rankings', 'Rankings')],
  },
  {
    id: 'competitors',
    title: 'Competitors: what the winners do',
    minutes: 8,
    goal: 'Use the teardown to see what the top ten pages share and where our page falls short.',
    read: [
      'For each priority search Search reads the top ten pages and measures them: how many words, whether they name the accreditation in a heading, show prices, show reviews, answer questions, carry FAQ markup and so on. Each measure is the median of the rivals, or n of m have it, shown next to ours.',
      'A short written summary adds What the winners share, Where we fall short and a Suggested outline. The AI only sees the figures, never the raw pages, and every number in its text is checked against the card.',
    ],
    stepsTitle: 'Read a teardown',
    steps: [
      { text: 'Open Competitors. At the top is Rivals in the top 10: the installers that appear most, how many searches they are top ten for and how many in the top three.', open: S('/competitors', 'Open Competitors') },
      { text: 'Pick one search and open its What it takes table. Find three rows where we are well below the top ten, such as words, subheadings or questions answered.' },
      { text: 'Read The write-up. Does Where we fall short agree with the table? If a sentence names a number that is not in the table, it is wrong: tell an admin.' },
      { text: 'Look at a rival’s page card: Searches it ranks for and Its best pages. This is how to spot a competitor’s strongest page.' },
      { text: 'An admin can press Rebuild for a search. It shows a pre-flight estimate of the DataForSEO and AI cost first. Read the estimate and cancel.', adminOnly: true },
    ],
    callouts: [
      { kind: 'tip', title: 'Why the teardown matters for writing', text: 'The brief for a new page takes its outline, word range and questions from this teardown, so a stale teardown gives a stale brief.' },
      { kind: 'watch', title: 'Copy the structure, never the words', text: 'The point is to cover what the winners cover, better. Do not copy their wording. The checks flag more than 30% overlap with rival text.' },
    ],
    quiz: [
      {
        q: 'What does the AI write-up on a teardown get to see?',
        options: ['The full rival pages', 'The measured figures only', 'Our CRM data', 'Nothing: it is hand written'],
        answer: 1,
        why: 'It works from the numbers and every number in its text is checked against the card.',
      },
    ],
    help: [H('competitors', 'Competitors')],
  },
  {
    id: 'plan',
    title: 'Plan: which pages to write',
    minutes: 15,
    goal: 'Understand how the planner scores opportunities and choose which pages to write or improve first.',
    read: [
      'Every Monday at 08:00 the planner gathers the searches we track, the keywords Google says we rank for, searches Search Console says we are close on, and the monthly research on rival gaps and keyword ideas. It groups searches that the same page could win (when their top tens share at least four web addresses) and gives each group a score.',
      'Score = volume × the click share we would gain by reaching number one × an intent weight × proof ÷ difficulty. Intent weights: local commercial 3, commercial 2, informational 1. Proof is 1 when we have real local work and 0.3 when we do not. A search nobody has measured counts as 10 searches a month.',
    ],
    table: {
      head: ['Action', 'Meaning'],
      rows: [
        ['Create', 'No page of ours ranks for the group yet. Write a new page.'],
        ['Improve', 'One of our pages already ranks, or a target page is set. Make it better.'],
        ['Hold', 'A town or case-study page where we have no recorded installs. It is not offered for writing: that would be a doorway page.'],
      ],
    },
    stepsTitle: 'Choose what to write',
    steps: [
      { text: 'Open Plan and read the card How the score works. The formula and weights are shown live.', open: S('/plan', 'Open Plan') },
      { text: 'Switch the queue to the Impact against effort view. Quick wins (high impact, low effort) come first, Big bets second. Fill-ins and Later wait.' },
      { text: 'Filter to Create. For the top three, read the page, type, searches covered, volume and score. Say which you would write first and why.' },
      { text: 'Filter to Improve. Find a group whose page is stuck between positions 8 and 30. That is striking distance: Search Console says we show with at least 10 impressions in 28 days, so a small improvement can win clicks fast.' },
      { text: 'Find one item marked Hold and read the reason. A town page needs a won or completed project in that town’s postcode districts, or installs marked yes in Settings › Target areas.' },
      { text: 'Set an owner, status and due date on one item. The statuses run Idea, Briefed, Drafting, In review, Published, Measuring.' },
      { text: 'Beside a Create or Improve item, the button Write it opens the Content studio for that group. You will use it in the next lesson.' },
    ],
    callouts: [
      { kind: 'tip', title: 'Scoring is free; research is not', text: 'Re-score now (free) can be pressed by an editor at any time. Keyword research on the 1st of the month uses paid DataForSEO calls and shows its total before an admin confirms.' },
      { kind: 'watch', title: 'Do not build town pages for towns with no work', text: 'Google treats near-identical town pages as doorway pages and can demote the whole site. A town page needs real local proof: installs, photos, a local review.' },
      { kind: 'tip', title: 'The website’s own page rules apply too', text: 'Every page, however it is made, is also checked against the Facts sheet under CMS › Facts sheet. That is covered in the CMS guide.' },
    ],
    quiz: [
      {
        q: 'Why is a Hold item not offered for writing?',
        options: ['It scored zero', 'It is already published', 'The AI cannot write it', 'It is a town or case-study page where we have no recorded installs, so it would be a doorway page'],
        answer: 3,
        why: 'Hold protects the site from thin, copied location pages.',
      },
      {
        q: 'Which is usually the fastest win?',
        options: ['A new page for a search nobody makes', 'An Improve item at positions 8 to 30 with real impressions', 'A Hold item', 'A town page with no proof'],
        answer: 1,
        why: 'It already shows. A better page can lift it into the top ten without waiting to be discovered.',
      },
    ],
    help: [H('plan', 'Plan')],
  },
  {
    id: 'write',
    title: 'Writing a page in the Content studio',
    minutes: 20,
    goal: 'Take a planned page from brief to a draft that passes the checks, with the proof a real page needs.',
    read: [
      'The Content studio turns a planner group into a page in steps: Brief, Proof pack, Draft, Checks, Approval, Measures. Each step must finish before the next opens.',
      'Every Monday at 09:00 it also starts up to three of the top Create ideas itself (the weekly limit is set in Settings › Content rules). It builds and accepts the brief, fills in the proof it can know for certain, and asks you for the rest in Needs you.',
    ],
    stepsTitle: 'Work one page through',
    steps: [
      { text: 'Open Content. Find the cards Waiting for approval, Being written, Published and measuring and Rejected. Note the count New pages this week: x of 3.', open: S('/content', 'Open Content') },
      { text: 'Click Start a page and pick a group from the Plan. The brief is built from stored data only, so it costs nothing.' },
      { text: 'Read the brief: the outline (the headings the top ten share), the questions people ask, the word range and the links in and out. The word range is 0.9 to 1.25 times the top-ten median. Edit anything that does not fit, then accept it.' },
      { text: 'Open the Proof pack. By default it asks for a real project, a photo we have permission to use, the network operator, real prices picked from the package list (never typed), a real review and the author. Fill in what is missing. Drafting stays locked until the required items are in.' },
      { text: 'Press Write the draft. Pages are written through the same page writer as the CMS; articles through the blog writer. One draft is written every two minutes, and none once the AI spending cap is reached.' },
      { text: 'Read every line of the draft out loud. Compare each fact with the proof pack. The writer is told to use only proof-pack figures, but check anyway.' },
      { text: 'Look at the Checks panel. Blocking checks must pass; advice checks only suggest. Fix what it lists with Save and check, or Write again with the fixes.' },
      { text: 'When every blocking check passes, press Send for approval. The page appears in Needs you for an admin.' },
    ],
    callouts: [
      {
        kind: 'tip',
        title: 'The checks',
        text: 'Blocking: only the credentials we hold (MCS, RECC and NAPIT) are named; every figure is in the proof pack; no banned claims (NICEIC, TrustMark, Which? Trusted Trader, award-winning, number one and #1 by default); under 30% overlap with our pages or rivals; title 50 to 60 characters; description 120 to 158; valid structured data; at least three internal links; the weekly limit. Advice only: answers first, length, and last checked dates on figures.',
      },
      { kind: 'watch', title: 'Never type a price, saving or review that is not real', text: 'Prices come from the package list. A review must be a real review quoted word for word. Invented figures break UK advertising rules and can be reported to the regulator.' },
      { kind: 'tip', title: 'Refresh mode', text: 'Starting from a live page gives suggested section edits instead of a new draft. Make them in the website editor, then an admin presses The edits are live: restart the measures.' },
    ],
    quiz: [
      {
        q: 'What stops the writer starting a draft?',
        options: ['The weekly limit only', 'An incomplete proof pack', 'A slow internet connection', 'Nothing: it writes immediately'],
        answer: 1,
        why: 'Drafting stays locked until the required proof is in: real work, a photo with permission, a review and the rest.',
      },
      {
        q: 'Where do the prices on a draft come from?',
        options: ['The writer’s own knowledge', 'The competitors’ pages', 'The package list, picked not typed', 'Whatever the editor types'],
        answer: 2,
        why: 'Figures must be in the proof pack, and prices are picked from the package list so they cannot be made up.',
      },
    ],
    help: [H('content', 'Writing pages with Search')],
  },
  {
    id: 'edit',
    title: 'Editing the page in the website editor',
    minutes: 15,
    goal: 'Polish a studio draft in the CMS editor, add real pictures, and clear the Page checks.',
    read: [
      'A draft in the Content studio is held on its own until it is approved. After approval it is part of the website, so any further editing happens in the website editor (Manage CMS). The editing skills are in the CMS guide: this lesson is the checklist for a page that came from Search.',
    ],
    stepsTitle: 'Polish before you approve (or after, to improve)',
    steps: [
      { text: 'Open the CMS guide and finish the lessons Change words, buttons and pictures and Check before you publish, if you have not already.', open: { label: 'Open the CMS guide', href: '/admin/cms-guide' } },
      { text: 'Open the Facts sheet and read it once. It is the only source of what a page may say about Heliaxis: credentials, warranties, offers, approved reviews.', open: { label: 'Open the Facts sheet', href: '/admin/cms-facts' } },
      { text: 'Open the page in Manage CMS. Give every picture slot a real photo and alt text. A real install photo beats a stock photo, and AI images may never be used as a Heliaxis install.', open: { label: 'Open Manage CMS', href: '/admin/cms' } },
      { text: 'Check each button label is different and says what the reader gets, and every button goes to a page that matches its label.' },
      { text: 'Open Page checks and find your page. Fix every error. Warnings are worth fixing too.', open: { label: 'Open Page checks', href: '/admin/cms-checks' } },
      { text: 'Open the SEO tab of the page and check the title, the description and the address. A live page’s address should never change without a redirect.' },
    ],
    callouts: [
      { kind: 'watch', title: 'Edit in one place at a time', text: 'The CMS saves the whole site in one go. Editing in two tabs, or while another person edits, can undo work. Agree who is editing.' },
      { kind: 'tip', title: 'Testimonials only if approved', text: 'A Testimonials section only appears on the live site if it was filled from the Facts sheet’s approved testimonials. Anything typed in is hidden.' },
    ],
    quiz: [
      {
        q: 'Where do you change a page’s pictures and wording after it has been written?',
        options: ['The Content studio', 'The Facts sheet', 'The website editor (Manage CMS)', 'Plan'],
        answer: 2,
        why: 'The studio holds a draft until approval; the website editor is where pages are edited.',
      },
    ],
    help: [H('content', 'Writing pages with Search')],
  },
  {
    id: 'publish',
    title: 'Approving, publishing and measuring',
    minutes: 12,
    goal: 'Approve a page properly, know what happens next, and read the day 14, 28 and 90 measures.',
    read: [
      'Only an admin or the owner can Approve and publish. The checks run again at that moment. A page is written straight into the website and goes live at once; an article is added through the blog and only that article is published. The page then joins the sitemap, the search engines that support it are told (IndexNow), the Needs you item clears and the Plan row becomes Published.',
    ],
    table: {
      head: ['When', 'What is recorded'],
      rows: [
        ['Day 0', 'The baseline: best position, impressions and clicks on the day it went live.'],
        ['Day 14', 'First look. The Plan row becomes Measuring.'],
        ['Days 28 and 56', 'The trend: best position, impressions, clicks, and enquiries landing on the page.'],
        ['Day 90', 'The verdict. Moved means best position up by 3 or more places, or it entered the top 100.'],
      ],
    },
    stepsTitle: 'Approve and follow it',
    steps: [
      { text: 'Open the approval item in Needs you. Open the page, read it once more, and read the checks. An admin chooses Approve and publish, Send back (with a note) or Reject.', adminOnly: true },
      { text: 'After publishing, open the live address in a private window and look at it on a phone.' },
      { text: 'Open Site health and look for the page in the index and sitemap checks. A new page should appear in the sitemap straight away, and in Google’s index within days.', open: S('/health', 'Open Site health') },
      { text: 'Open Content, find the page under Published and measuring, and read its columns: Live at, Day 0, Day 14, Day 28, Day 90 and Enquiries.' },
      { text: 'Open Leads and find the page under By landing page to see enquiries counted for it.', open: S('/leads', 'Open Leads') },
    ],
    callouts: [
      { kind: 'tip', title: 'If it has not moved by day 90', text: 'The page returns to Plan as Improve, and Needs you raises a Refresh item due in 14 days. Pages are not abandoned: they are improved.' },
      { kind: 'watch', title: 'Approving puts the page live straight away', text: 'There is no further Publish step. Check it thoroughly before pressing Approve, because the website is public the moment you do.' },
    ],
    quiz: [
      {
        q: 'When is a page’s first measurement taken?',
        options: ['Never', 'Day 0, the day it goes live, as the baseline', 'After a year', 'Only if an admin asks'],
        answer: 1,
        why: 'Day 0 is the baseline, then days 14, 28, 56 and 90 are compared with it.',
      },
      {
        q: 'A page has not moved at day 90. What happens?',
        options: ['It is deleted', 'It returns to Plan as Improve with a Refresh item', 'Nothing', 'It is republished'],
        answer: 1,
        why: 'Search treats no movement as a reason to improve the page, not remove it.',
      },
    ],
    help: [H('content', 'Writing pages with Search'), H('site-health', 'Site health')],
  },
  {
    id: 'others',
    title: 'Local, AI answers, Site health and Leads',
    minutes: 12,
    goal: 'Know what each of the other screens tells you and which of their numbers to trust.',
    read: ['These four screens do not decide what to write, but they tell you whether the writing is working.'],
    table: {
      head: ['Screen', 'How to read it'],
      rows: [
        ['Local', 'The map grid is 5 by 5 points across 10 km. Green is rank 1 to 3, light green 4 to 10, amber 11 to 20, red not in the top 20. Average rank counts only points where we are in the top 20. Also: our Business Profile against rivals (rating, reviews, photos, replies) and the review pace to match.'],
        ['AI answers', 'Every figure is an API sample: each active question asked three times on each connected engine monthly. Consumer apps may answer differently. Wrong facts about us (a credential we do not hold, a wrong phone number) each raise a Needs you item.'],
        ['Site health', 'Audit score out of 100, pages in Google’s index, in the sitemap, orphan pages, canonical mistakes, structured data problems, mobile speed. A page passes mobile speed with performance 50 or more and largest paint at or under 4 seconds.'],
        ['Leads', 'Enquiries by channel, by page group and by landing page. Organic means Google search, Bing search, Business Profile and AI assistants. Cost per enquiry counts only what the portal costs to run against Meta ad spend, not staff time.'],
      ],
    },
    stepsTitle: 'See each one',
    steps: [
      { text: 'Open Local and find the map grid. Where are the red points? Those are the areas where we are not in the top 20.', open: S('/local', 'Open Local') },
      { text: 'Open AI answers. Read Names us and Cites our site, then the list Wrong facts about us. Are there any?', open: S('/ai', 'Open AI answers') },
      { text: 'Open Site health. Read the audit score and the Title and description suggestions. An editor can approve or dismiss each; an admin can set whether they go live after a delay or straight away.', open: S('/health', 'Open Site health') },
      { text: 'Open Leads. Find the channel with the most won enquiries. Compare Google search with Meta ads for cost per enquiry.', open: S('/leads', 'Open Leads') },
    ],
    callouts: [
      { kind: 'watch', title: 'AI answers are samples', text: 'Never quote an AI mention figure as exact. It is a sample taken through APIs, and the consumer apps can answer differently.' },
      { kind: 'tip', title: 'Areas without a grid', text: 'West Wales, South West England, Wiltshire, Ceredigion and Powys are organic only: they are won through town pages and reviews, not the map grid.' },
    ],
    quiz: [
      {
        q: 'What does a red point on the map grid mean?',
        options: ['A broken check', 'We are not in the top 20 there', 'A paid advert', 'A competitor’s office'],
        answer: 1,
        why: 'Red means we do not appear in the top 20 for that point on the grid.',
      },
    ],
    help: [H('local', 'Local'), H('ai-answers', 'AI answers'), H('site-health', 'Site health'), H('leads', 'Leads')],
  },
  {
    id: 'money',
    title: 'Money, limits and good habits',
    minutes: 8,
    goal: 'Know what costs money, where the caps are, and the habits that keep Search safe and useful.',
    read: [
      'Search spends money in two places: DataForSEO (rankings, research, map grids, AI sampling) and AI writing. Both have caps, and every paid button shows its estimate before it spends anything.',
    ],
    table: {
      head: ['Spend', 'The guard'],
      rows: [
        ['DataForSEO', 'A monthly cap, $40 by default, set in Settings › Budget (owner only). Every paid button refuses if spend plus its estimate would pass the cap. Needs you warns at 80%, and the Overview flags a balance under $10.'],
        ['AI writing', 'Drafts and teardown write-ups stop when the month’s AI spend reaches the AI cap set under Social › Costs.'],
        ['Run now', 'A small cost per tracked search, shown before you confirm. Admins and owners only, and refused if a run is still waiting.'],
        ['Check now', 'About $0.02 for one live search, once per 24 hours per person and search.'],
      ],
    },
    stepsTitle: 'Know the limits',
    steps: [
      { text: 'Open Settings › Budget and read the monthly cap and this month’s spend. Only the owner can change it.', open: S('/settings', 'Open Settings') },
      { text: 'Look at the Run now button. Click it and read what it says it will cost before choosing to go on. Close it without running unless an admin has asked.' },
      { text: 'Open Reports and read the latest weekly report. It is final from Wednesday and never rebuilt. A provisional one can be rebuilt with today’s data by an admin.', open: S('/reports', 'Open Reports') },
      { text: 'Write your own routine: when you will open Needs you, which screen you will read first on Monday, and who approves pages.' },
    ],
    callouts: [
      { kind: 'tip', title: 'A good week', text: 'Monday: read the Overview and Needs you. Tuesday: fill in proof packs for pages the auto-draft started. Wednesday: read the final report. Thursday: review drafts and approve one or two good ones. Friday: look at what moved on pages that are 14 or 28 days old.' },
      { kind: 'watch', title: 'Do not publish faster than you can check', text: 'The limit of three new pages a week is a feature. Pages with real proof outrank a pile of thin ones, and Google penalises mass-produced pages.' },
    ],
    quiz: [
      {
        q: 'Who can raise the monthly DataForSEO cap?',
        options: ['Any viewer', 'Any editor', 'Only the owner', 'Anyone with the Search link'],
        answer: 2,
        why: 'Budget changes and overriding the cap are owner-only.',
      },
      {
        q: 'Why is there a limit on new pages per week?',
        options: ['To save the AI budget only', 'Real proof takes time, and pages without it do not rank or can be penalised', 'The editor is slow', 'There is no reason'],
        answer: 1,
        why: 'Quality and real proof beat volume.',
      },
    ],
    help: [H('settings', 'Settings'), H('reports', 'Reports')],
  },
];

for (const l of SEO_LESSONS) l.learn = SEO_LEARN[l.id];

export const SEO_COURSE: Course = {
  id: 'seo',
  title: 'Search and content course',
  intro: 'What the Search portal does, how to read it, which pages to write and how to write, edit, publish and measure them.',
  storageKey: 'hx-seo-guide-v1',
  where: 'Academy › Search and content course',
  checked: SEO_CHECKED,
  lessons: SEO_LESSONS,
  finishNote: 'Print the completion sheet to hand to whoever is training you, then work one real page through from the Plan to day 14.',
};

/** Every course in the Academy, in the order shown. */
export const COURSES: Course[] = [CMS_COURSE, SEO_COURSE];
