/**
 * The teaching text for the Search course (HAP Academy › Search and content), read before each lesson's quiz.
 * One list of sections per lesson id in lib/seo-guide.ts. Every screen name, button and number here comes from the code of the
 * Search portal (src/app/admin/search, src/lib/search) and its Help articles (src/content/help/search). If a screen, a label,
 * a threshold or the schedule changes, change the section that names it.
 */
import type { Section } from './cms-guide';

export const SEO_LEARN: Record<string, Section[]> = {
  what: [
    {
      title: 'What Search is, and why it matters',
      where: 'Analytics > Search',
      body: [
        'Search is the part of HAP that looks after how Heliaxis shows up on Google and in AI answers such as ChatGPT. It answers three plain questions: where are we on Google, what do the sites that beat us do, and which pages should we build next to win more enquiries.',
        'It matters because most people who need solar or a battery start by typing a question into Google. If we are not on the first page for the searches they use, they never see us. Search measures that, works out the best page to write next, helps write it with real Heliaxis facts, and then checks whether the page brought enquiries.',
        'It runs as one weekly loop: measure, look at what the winners do, plan, write, approve and publish, then measure again. You do not need to understand Google to use it. You need to read a few screens, fill in real proof, and make careful decisions.',
      ],
      points: [
        'It lives under Analytics in the HAP menu, labelled Search: SEO and AI answers (short name Search). You also reach it from the Search tile on the dashboard.',
        'The older page Analytics > SEO and AI report still updates, but Search is the one to learn and use.',
        'You only see it if your account has the Search portal ticked. If the menu item is missing, ask an admin to give you Search in Users.',
      ],
    },
    {
      title: 'The ten screens and the question each one answers',
      where: 'Search (the dark rail on the left)',
      body: [
        'The dark rail down the left has one button for each screen. Learn them as questions, because that is how you will use them day to day.',
      ],
      points: [
        'Overview: how are we doing this week against last week?',
        'Reports: what did the frozen weekly and monthly reports say?',
        'Rankings: where do we sit on Google for each search we track?',
        'Competitors: what do the pages and businesses beating us have in common?',
        'Plan: which pages should we write or improve next?',
        'Content: write them, check them, approve them and watch how they do.',
        'Local: where do we show in the map under Google’s results?',
        'AI answers: do ChatGPT, Gemini, Perplexity and Claude name and cite us?',
        'Site health: can Google find, read and index our pages at all?',
        'Leads: which enquiries did search bring?',
        'At the bottom of the rail are three more things: Needs you (with a red count), Settings, and the gold Run now button.',
      ],
    },
    {
      title: 'Find your way round the screen',
      where: 'Search > Overview',
      body: ['Spend five minutes clicking round before you read anything else. Nothing here costs money unless you press a button that says what it will cost first.'],
      how: [
        'Open Analytics > Search. The page that opens is Overview. The dark header at the top says what you are looking at and how fresh the data is, for example Search Console data to a given date and Rankings of a given Monday.',
        'Look at the side panel next to the rail. It holds the filters: Period, Compare with, Device, Area tier, Town, Service and Intent. They apply to every chart and table on that page.',
        'Change Period from This week to Last 4 weeks. The numbers change. The choice is kept in the web address, so you can send someone the link and they see the same view.',
        'Under the filters are Saved views. They remember a set of filters, but only in your own browser, so a colleague will not see yours.',
        'Click Needs you at the bottom of the rail. This is the single list of everything waiting on a person. Read the first two items: each says what, why, who and by when.',
        'Click Settings. It opens on the setup checklist, which says Done, Needs action, or Can’t check automatically for each thing Search depends on.',
      ],
    },
    {
      title: 'The weekly rhythm: what happens by itself',
      body: [
        'Most of Search runs on a timetable, in UK time, with nobody pressing anything. Knowing the timetable stops you asking why a number has not moved yet.',
      ],
      points: [
        'Sunday 23:00: Google is checked for every tracked search, on a phone, in each search’s town. Results are ready by Monday morning.',
        'Every day: the Search Console import, the index check for key pages, Business Profile figures, page measurements and the setup checklist.',
        'Monday: the site audit, the health checks, the keywords Google already ranks us for, the competitor teardowns, the weekly report (provisional) at 07:00, then the planner scores the pages to build at 08:00, then the weekly auto-draft at 09:00.',
        'Wednesday 07:00: the weekly report becomes final and is emailed to the people listed in Settings > Reports and alerts.',
        'Every hour: pages waiting for their proof pack are checked, and drafted as soon as the pack is complete.',
        'The 1st of the month: desktop rankings and keyword research. The 2nd and 3rd: the map grid, then the AI answer sampling. The first Tuesday: the monthly Growth Report.',
      ],
    },
    {
      title: 'Who can do what, and what Search never does',
      where: 'Search > Settings > Access',
      body: [
        'Your role in Search is set in Settings > Access. Roles stack up. A viewer can read. An editor can also start pages, fill in proof packs and draft. An admin can also spend money and approve and publish. The owner can also change business facts, the budget, the weekly limits and access.',
        'The most important rule is that Search never publishes by itself. It plans, drafts and checks. A person adds the real proof, and an admin presses Approve and publish. That is deliberate: Google demotes mass-produced pages that have nothing real behind them, and our own claims rules only allow facts we can stand behind.',
      ],
      points: [
        'Mistake: asking an editor to publish. They can draft and send for approval, but only an admin or the owner can approve.',
        'Mistake: pressing Run now to see what happens. It spends money. Read the dialog, then close it unless an admin has asked for a run.',
        'Every paid button shows what it will cost before it spends anything, and the monthly caps stop overspending. Lesson 10 covers the limits in full.',
      ],
    },
    {
      title: 'A worked example: your first Monday',
      body: [
        'It is Monday at ten. You open Search. The Overview header says the rankings are from this morning. You glance at the eight tiles and see Average position is green. You open Needs you and find three items: Approve the page for a battery page, Add proof for a town page the auto-draft started at nine, and Ranking drop for one priority search.',
        'You do not need to do all three at once. You open the ranking drop first, because it has the nearest due date, and decide whether it is a wobble or a real fall (the Rankings lesson shows how). You leave the approval for an admin, and you add proof for the town page later in the week. Each item closes by itself when its cause clears, so the list shrinks as you work.',
        'That is the whole job in miniature: read the Overview, open Needs you, do the most urgent thing, and leave the rest of the week to the schedule.',
      ],
    },
  ],

  overview: [
    {
      title: 'What the Overview is for',
      where: 'Search > Overview',
      body: [
        'The Overview is the first page Search opens on. It compares one period with the one before it, on eight headline tiles, then shows charts and tables underneath. Use it once a week to answer one question: are we getting more visible and more enquiries, or fewer?',
        'By default it shows This week against the period before. Weeks run Monday to Sunday. You can change Period (This week, Last week, Last 4 weeks, This month, Last month, Quarter) and Compare with (The period before, or Same period last year) in the side panel.',
      ],
    },
    {
      title: 'The eight tiles',
      where: 'Search > Overview, top of the page',
      body: ['Each tile shows the figure, the change in numbers and per cent, and a 12 week trend line. Green is better and red is worse. Hover a tile to see where its figure comes from.'],
      points: [
        'Organic enquiries: enquiries whose channel is Google search, Bing search, our Business Profile or an AI assistant. Enquiries from ads or direct visits are not in it.',
        'Organic clicks: clicks from Google search to our site, from Search Console.',
        'Impressions: times we were shown in Google search, from Search Console.',
        'Average position: our average Google position, weighted by impressions. Lower is better, so a fall from 9 to 6 shows green.',
        'In the top 3: how many tracked searches have us in Google’s top 3. The note gives the top 10 count too.',
        'Visibility: a score from 0 to 100 for our share of the clicks available across every tracked search. 100 would mean first place for everything. It is weighted by how often each search is made, so it moves when popular searches move.',
        'Business Profile actions: calls, website clicks and direction requests, once the Business Profile is connected.',
        'AI mention share: the share of sampled AI answers that name Heliaxis. It is sampled monthly, so it moves slowly.',
      ],
    },
    {
      title: 'How to read it without being fooled',
      body: ['Numbers on this page are easy to misread. These habits keep you honest.'],
      how: [
        'Check the freshness first. The header says how recent Search Console data and rankings are. Search Console runs two to three days behind, so the newest days always look low. That is not a drop.',
        'Find any tile where the percentage is hidden and the change is marked small numbers. That happens when last period’s figure was under 10. A jump from 2 to 4 is 100 per cent but means almost nothing, so Search shows only the change in numbers.',
        'Look at the trend line, not just the arrow. One red week inside a rising line is noise. Three red weeks in a row is a story.',
        'Compare like with like. If you set Period to This week early on a Monday, the week has barely started. Use Last week for a full picture.',
        'Use the Device filter deliberately. Phone is checked weekly and desktop monthly, so desktop shows fewer runs.',
      ],
    },
    {
      title: 'The cards underneath, and what to do with them',
      where: 'Search > Overview, below the tiles',
      body: ['Each card answers a follow-up question. Read them in this order.'],
      points: [
        'Website changes: the site health score, how many suggested title and description changes are waiting for a reviewer, and how many went live in the last week. The links open Site health to review, approve all, or put one back.',
        'Who ranks instead of us: the installers holding Google’s top 10 across our tracked searches, with how many searches each is in, how many in the top 3, and their best place. Directories, councils and news sites are left out on purpose.',
        'Who is in the map pack: the three businesses Google shows under the map, by how many searches they appear in. The map pack depends heavily on distance, so it is strongest near each firm’s address.',
        'Clicks and impressions, 26 weeks: a line chart. Clicks rising with impressions flat means more of the people who see us are choosing us.',
        'Position bands by week: how many tracked searches sit at 1 to 3, 4 to 10, 11 to 20, 21 to 50, 51 to 100, or not found. Searches moving up a band is the real signal of progress.',
        'Winners and losers: the biggest rises and falls since the last run, ranked by places moved times how often the search is made. Out of the top 100 counts as 101. Click one to open it in Rankings.',
        'Needs you: the five most urgent items.',
        'Leads by channel: enquiries this period against before, by where they came from.',
        'Data health and spend: when each feed last ran, this month’s DataForSEO spend against its cap, and the balance.',
      ],
    },
    {
      title: 'Mistakes and what to do about them',
      body: ['Most Overview mistakes come from reading too much into too little. Check these before you act on anything you see.'],
      points: [
        'Reading one week as a verdict. A search can wobble a few places between runs for no reason. Judge a trend over several weeks.',
        'Celebrating a percentage on small numbers. If it says small numbers, ignore the percentage.',
        'Treating an empty card as bad news. The Recent pages card still carries old wording saying the studio arrives in a later phase, and a tile note can say something similar. The Content studio and AI answers are live, so read those screens instead.',
        'Panicking at a red tile for Business Profile actions or AI mention share when the profile is not connected or the monthly sampling has not run. Check Settings > Connections and the AI answers screen first.',
        'Forgetting the filters. If Area tier, Town or Service is set, every number is for that slice only. Clear them before comparing with last week.',
      ],
    },
    {
      title: 'A worked example',
      body: [
        'On Monday you open the Overview with Period set to Last week. Organic clicks are green, but Average position shows a small red change and Visibility is flat. Impressions rose, so Google is showing us more, but our position slipped a little.',
        'You scroll to Position bands by week and see two searches slid from the 4 to 10 band into 11 to 20. Winners and losers names them. You click the biggest loser to open it in Rankings and check the history and who now sits above us (the next lesson). It turns out a rival published a new page.',
        'Nothing else on the page needed action, so you move on. The Overview did its job: it told you where to look, in under two minutes.',
      ],
    },
  ],

  rankings: [
    {
      title: 'What Rankings shows',
      where: 'Search > Rankings',
      body: [
        'Rankings lists every search we track, meaning the exact phrase a customer types, with where our site sits on Google for it. The position is Google’s ordinary (organic) place from 1 to 100, as a person on a phone in that search’s town sees it. The phone check runs every Sunday night and the desktop check once a month. Switch Device in the side panel to see desktop.',
        'This is the screen to use when the Overview says something moved and you want to know which search, which page, and who is above us.',
      ],
    },
    {
      title: 'Reading the table',
      where: 'Search > Rankings > Tracked searches',
      body: ['The table is ordered by priority first, then by our position. It is not a sortable table, so scan the Opportunity column for the biggest numbers. The line above it counts how many are in the top 10, in the top 100 and in the map pack.'],
      points: [
        'Search and Town: the phrase and its town. A gold P1 chip means priority 1, the searches we care about most.',
        'Position: a number from 1 to 100. A dash means we are not in the top 100, so there is no rank to report. The word failed means the check for that search errored and it is left out of the totals.',
        'Change: places moved since the previous run. Up is better. It says new or out when we entered or left the top 100.',
        'Ranking page: which of our pages Google chose. If none ranks, the search’s target page is shown instead.',
        'Map pack: our place among the businesses under the map, if any.',
        'AI Overview: cites us means Google’s AI answer links to us. shown means an AI answer appears but does not link to us.',
        'Top rival, and Volume (monthly searches when known).',
        'Opportunity: the clicks a month we would gain by reaching number one. It is volume times the share of clicks we do not yet have, and a search with unknown volume counts as 10.',
        'Chip two pages: two of our own pages rank for the same search and compete with each other. Chip differs from Search Console: our check and Google’s own 30 day average are more than 10 places apart, so do not trust either blindly.',
      ],
    },
    {
      title: 'Using it, step by step',
      body: ['Work through the screen in this order the first few times. It takes about ten minutes.'],
      where: 'Search > Rankings',
      how: [
        'Open Rankings. Read the line above the table: how many tracked searches are in the top 10, in the top 100 and in the map pack. Note it for next week.',
        'Run your eye down the Opportunity column. The biggest numbers are the searches where reaching number one would bring the most clicks.',
        'Click a row. A drawer opens with our position over the last 26 runs, the search features shown, the map pack businesses, and the full top 100 with our row highlighted. Look at who sits directly above us and what kind of page it is.',
        'Check the history line. A steady line with one dip is a wobble. A steady slope down over many runs is a real loss.',
        'Look for the two pages chip. If it is there, decide which of the two pages should win. Do not fix it yourself here: the Plan treats it as an Improve job.',
        'Scroll to Untracked wins. These are keywords Google already ranks us for that we do not track yet, from an estimate that can lag by weeks. Press Track on one worth watching and it joins the weekly run.',
        'To add searches in bulk, use Settings > Keywords. Add them as search, then a bar, then the town, one per line.',
      ],
    },
    {
      title: 'What good and bad look like, and what to do next',
      body: ['Once you can read the table, you need a sense of what a healthy one looks like and what each pattern asks you to do.'],
      points: [
        'Good: more searches sitting in the top 10 and top 3 week after week, and Opportunity falling as we climb. A search in the top 3 earns most of the clicks.',
        'Watch for the cliff. The top of page one gets far more clicks than the bottom, and page two gets very few. A move from 11 to 9 matters more than 41 to 39.',
        'A search stuck between positions 8 and 30 with real impressions is striking distance. It is the cheapest place to win, and the Plan picks it up as an Improve item.',
        'A dash on an important search means we have no good page for it. That is a Create job in the Plan.',
        'An AI Overview that shows but does not cite us means answering the question better on our page, with clear short answers near the top.',
        'Alerts: for priority 1 searches, Needs you raises a Ranking drop item when we fall 5 or more places (the default, changeable in Settings > Reports and alerts), fall out of the top 100, or leave the map pack.',
      ],
    },
    {
      title: 'The paid button, and mistakes to avoid',
      where: 'Search > Rankings > a search’s drawer',
      body: [
        'In the drawer, Check now, about $0.02 checks that one search on Google straight away. It can be used once a day per person and search, and only admins can press it. Use it when you have just published a change and need today’s answer. For everything else wait for Sunday night.',
      ],
      points: [
        'Mistake: reacting to a single run. Rankings move around. Wait for the next run before you act, unless a Ranking drop item has been raised.',
        'Mistake: pressing Check now on many searches to feel busy. It spends real money and teaches you nothing a week’s data would not.',
        'Mistake: comparing phone and desktop. They are different runs on different days.',
        'Mistake: adding hundreds of vague searches. Track phrases a real customer would type, with a town.',
      ],
    },
    {
      title: 'A worked example: reading a ranking drop',
      body: [
        'Needs you shows Ranking drop for “battery storage installer cardiff”, priority 1. You open Rankings and click the row. The drawer shows our line sat at 7 for months, then went to 12 this week. Above us, in positions 8 to 11, are two new rivals and a directory.',
        'You check the Ranking page column and find it is the same page as before, so Google has not swapped us for a different page of ours. The two pages chip is not there, which rules out our own pages competing. You open Competitors for that search (next lesson) to see what the new rivals did differently.',
        'You do not panic and you do not press Check now. You note the date, mark the Needs you item Snooze for a week, and see on next Monday’s run whether it recovered. If it did not, the Plan will show it as an Improve opportunity with a bigger gain.',
      ],
    },
  ],

  competitors: [
    {
      title: 'What Competitors is, and why it is useful',
      where: 'Search > Competitors',
      body: [
        'Competitors takes apart the top 10 pages for each priority 1 search and tells you what it takes to compete. For each search it measures the rivals’ pages: how long they are, whether they name MCS in a heading, show prices, show reviews, answer questions, and what structured data they use. It puts the same measures for our page beside them.',
        'It matters because it turns a vague wish (write a better page) into a checklist (the winners all answer these questions and show prices, and we do not). The brief for a new page takes its outline and word range from this teardown, so a good teardown gives a good page.',
        'Search reads each top 10 page after the Sunday run, only where the site’s robots.txt allows it, and builds the teardowns on Monday at 07:00. Teardowns use the weekly phone run, so the Device filter does not change them.',
      ],
    },
    {
      title: 'Rivals in the top 10',
      where: 'Search > Competitors, top card',
      body: ['The first card lists the installers that appear most often across our priority searches. Directories, advice sites and social networks are left out.'],
      points: [
        'Site: the rival’s domain. Click it to open its own page.',
        'Searches in the top 10, and the total in view: how many of our searches that rival is top 10 for.',
        'In the top 3 and Best place: how often it wins outright, and its best single position.',
        'The link at the top right of the card switches between Priority-1 searches only and Show every priority.',
        'A rival that appears across many searches is a serious competitor. One that appears once is probably strong on a single page.',
      ],
    },
    {
      title: 'Reading a teardown card',
      where: 'Search > Competitors, one card per search',
      body: ['Each priority search has its own card. Under its name it says where we are: our organic position and our map pack place.'],
      how: [
        'Find What it takes. The columns are Measure, Top 10 not us, Ours and From. The middle column shows the median of the rivals, or how many of them have something, for example six of ten.',
        'Look for rows where we are well below the rivals: words, subheadings, questions answered, prices shown, reviews shown. Those are the gaps.',
        'Look at the chips under the table. They list page types in the top 10 and the structured data types rivals use. A gold chip means ours has it too.',
        'Open The top 10 and the map pack. You see each ranking page with its type, and the map pack businesses with rating, review count and reviews in the last 90 days.',
        'Read The write-up. It has three parts: What the winners share, Where we fall short and Suggested outline.',
        'Check the small print under the write-up. It says which AI model wrote it, from the figures only and never from the pages themselves, and that every number in it is checked against the card.',
      ],
    },
    {
      title: 'Rival pages, and the paid Rebuild',
      where: 'Search > Competitors > a rival',
      body: [
        'Click a rival’s name to open its own page. It shows Searches it ranks for and Its best pages, with what Search read on each, plus its Business Profile (categories, rating, reviews) and how fast it is getting new reviews. This is how you spot a competitor’s strongest page and copy its structure, never its words.',
        'Admins (and the owner) see a Rebuild teardown button on each card. It reads the pages again and rewrites the write-up. It costs money, so it works in two steps: the first press prices it and shows the estimate, and only a second press spends. Read the estimate, then cancel if you do not need it.',
      ],
    },
    {
      title: 'What to do with it, and mistakes',
      body: ['A teardown is only useful if it changes what you write. Turn each finding into a task.'],
      points: [
        'Turn each gap into a task. If the winners show prices and we do not, the new page needs real package prices. If they answer eight questions and we answer two, add the missing questions.',
        'Check the write-up against the table. If a sentence quotes a number that is not in the table, it is wrong. Tell an admin. Lines with unsupported numbers are meant to be dropped, and the card says how many were.',
        'Copy the structure, never the words. The studio’s checks block a page with more than 30 per cent overlap with rival text.',
        'Do not try to beat everything. A page that matches the winners on the basics and has real proof (a local project, a real review) is usually enough.',
        'A stale teardown makes a stale brief. If the card is old and you are about to write a page, ask an admin to Rebuild teardown first.',
        'No teardown yet means the Monday run has not reached that search, or it is not priority 1. Set priorities in Settings > Keywords.',
      ],
    },
    {
      title: 'A worked example',
      body: [
        'You are about to write a page for “solar and battery installer newport”. You open Competitors and find its card. What it takes shows the rivals’ median page is well over twice as long as ours, most of them name MCS in a heading, most show prices, and most show reviews. Ours does none of those things.',
        'The write-up agrees. What the winners share lists a price table, local proof and a short FAQ. Where we fall short says our page is short and has no prices or local project. You copy the Suggested outline into your notes, then open the Plan to start the page.',
        'You did not read ten rival pages yourself. You read one card, and you left knowing the three things the new page must do better.',
      ],
    },
  ],

  plan: [
    {
      title: 'What the Plan is',
      where: 'Search > Plan',
      body: [
        'Every Monday at 08:00 the planner gathers everything Search knows about searches and turns it into a short, scored list of pages to build or improve. The sources are our tracked searches, the keywords Google already ranks us for, rival gaps (searches rivals rank for and we do not), keyword ideas, and searches where Search Console says we are in striking distance.',
        'It groups searches that one page could win, so we write one good page per topic and never a page per wording. Two searches share a group when their Google top 10s share at least 4 web addresses. Searches for our own name, for another business by name, for places outside our area, or for shopping for kit are left out.',
        'The Plan is also where the weekly auto-draft finds its pages. At 09:00 on Monday it starts the top new pages, up to the weekly limit.',
      ],
    },
    {
      title: 'How the score works',
      where: 'Search > Plan > How the score works',
      body: ['The card at the top of the Plan shows the live formula, so you never have to guess.'],
      points: [
        'Score = volume times position gain times intent weight times proof, divided by the difficulty band.',
        'Volume: monthly searches across every search in the group. A search Search Console only knows about counts its impressions over 28 days, and an unknown volume counts as a set number shown on the card.',
        'Position gain: the share of clicks at position 1 minus the share at our best position in the group now. If we are not in the top 100 it uses a fixed share shown on the card.',
        'Intent weight: local commercial counts 3, commercial 2, informational 1. A search like “installer cardiff” is local commercial.',
        'Proof: 1 when we have real local work (a won or completed project in that town’s postcode districts, or installs marked yes in Settings > Target areas), 0.3 when we do not.',
        'Difficulty band: how hard it is to rank, banded from 1 (easy) to 5 (hard). A higher band divides the score more.',
        'The owner can tune the weights under Tune the weights (owner) on the same card. Leave them alone unless you know why.',
      ],
    },
    {
      title: 'Create, Improve and Hold',
      body: ['Every group carries one of three actions, shown as a chip in the first column.'],
      points: [
        'Create: no page of ours ranks for the group yet. Write a new page.',
        'Improve: one of our pages already ranks, or a target page is set. Make that page better. This is the quickest win when the page sits between positions 8 and 30 with real impressions.',
        'Hold: a town page or case study for a town where we have no recorded installs. It is not offered for writing, because near-identical pages for towns we have not worked in are doorway pages. Google can demote a whole site for them. The reason is written under the row. To unlock a town, we need a won or completed project in its postcode districts, or installs marked yes in Settings > Target areas.',
      ],
    },
    {
      title: 'Working the queue, step by step',
      body: ['This is the core of the screen. Do it in order the first time.'],
      where: 'Search > Plan > Queue',
      how: [
        'Open Plan. Read the Queue heading: it shows how many groups are open. The table columns are Page, Type, Searches covered, Volume, Current best position, Score, and Owner, status and due date.',
        'Press Create, Improve or Hold at the top right of the card to filter. All shows everything. The table shows the top 40 by score, with a link to show them all.',
        'Press Impact against effort to switch view. It sorts the queue into four boxes: Quick wins (high score, less work), Big bets (high score, more work), Fill-ins (lower score, less work) and Later. Start with Quick wins.',
        'Under a row, open Searches and links to see every search in the group, its volume, where we are, and how it was grouped. This tells you what the page must cover.',
        'Set Owner, Status and Due date on the row. Statuses run Idea, Briefed, Drafting, In review, Published and Measuring. They update by themselves as the page moves through the studio, but you can set them to plan the week.',
        'Press Write it beside a Create or Improve item to open the Content studio for that group. Press Dismiss on anything that is not for us. It moves to a Dismissed list at the bottom, where Restore brings it back.',
        'Press Re-score now (free) at any time if you have changed something and want fresh scores. It only regroups what is already stored.',
      ],
    },
    {
      title: 'Research, cost and choosing',
      where: 'Search > Plan > Keyword pool and Keyword research this month',
      body: [
        'The Keyword pool card shows how many searches came from each source (Tracked, Labs: we rank, Search Console, Rival gap, Keyword idea) and when they were last refreshed. The tracked, ranked and Search Console ones refresh free before every scoring run. Rival gaps and keyword ideas are bought once a month from DataForSEO.',
        'The Keyword research this month card shows each step and its cost. An admin can press Keyword research now (or Carry on the research), and the button shows the estimate first and refuses to pass the monthly cap unless the owner overrides it.',
        'To choose what to write, use this order. First, a Quick win Improve item with real impressions. Second, a Create item for a service page with a high score and local proof. Third, a Create town page only where there is real local work. Leave Hold items alone.',
      ],
      points: [
        'Mistake: chasing a high score with proof of 0.3. The score is already pulled down, so a high score with low proof usually has a very big volume. Check you can supply real proof before you start.',
        'Mistake: starting many pages at once. There is a weekly limit on new pages, shown on the Content screen.',
        'Mistake: dismissing a Hold item because it looks unhelpful. Hold is protecting the site. Leave it, and it will unlock when real work appears.',
        'Mistake: writing a page for a search that the competitor teardown shows is dominated by directories. Check Competitors first.',
      ],
    },
    {
      title: 'A worked example: approving a planned page',
      body: [
        'You open the Plan and press Impact against effort. In Quick wins you see Create: “home battery installer newport” and Improve: the existing battery page. The Improve row says the page sits at position 14 with healthy impressions, and its score is high.',
        'You open Searches and links on both. The Create group has five searches, all with a Newport town. You check Settings > Target areas and see installs marked yes for Newport, so proof will be real. You set the owner to yourself, status to Briefed and a due date of Friday on the Create row, then press Write it.',
        'You leave the Improve item for later in the week, because it is a smaller job. You have chosen well: a page that can be backed with real local work, from a group where one page serves five searches.',
      ],
    },
  ],

  write: [
    {
      title: 'What the Content studio does',
      where: 'Search > Content',
      body: [
        'The Content studio turns a planned group into a page, one step at a time. The steps are Brief, Proof pack, Draft, Checks, Approval and Measures, and a bar across the top of each page shows where you are. Each step must finish before the next opens.',
        'The Content screen groups every page into Waiting for approval, Being written, Published and measuring, and Rejected. At the top it says New pages this week: x of the limit, with the limit set in Settings > Content rules.',
        'Writing goes through the same page writer and blog writer the CMS uses, and publishing lands in the CMS, so a published page is an ordinary website page you can edit later.',
      ],
    },
    {
      title: 'Start a page and check the brief',
      body: ['The brief is the plan for the page. Spend a few minutes on it, because everything later follows from it.'],
      where: 'Search > Content > Start a page',
      how: [
        'Press Start a page, or press Write it beside a group in the Plan. The Start a page screen has three lists: From the planner, From a tracked search, and Refresh a live page.',
        'Press Brief beside a planner group. You can also press Build it as a blog article if the topic suits an article. The brief is built only from stored data, so it costs nothing.',
        'Read the Brief card. It shows the main search and its siblings, the audience, the date and sources it was built from, and the Outline, the Questions to answer, the Length, the Schema, the Call to action and the Links out and Links in.',
        'Open Edit the brief if anything is wrong. You can change the outline (one heading per line), the word range, Kind (Website page or Blog article) and Page type. Press Save the brief to keep it, or Rebuild from the latest data to read the newest results again.',
        'Press Brief is right: on to the proof pack when you are happy. The word range is built from the top 10, so do not lower it to save effort.',
      ],
      points: [
        'The brief is only as good as the teardown behind it. If the Competitors card is old, ask an admin to Rebuild teardown first.',
        'Do not add headings the rivals never cover just to be different. Cover what the winners cover, then do it better with local proof.',
      ],
    },
    {
      title: 'The proof pack: real facts only',
      where: 'Search > Content > the page > Proof pack',
      body: [
        'The proof pack is where you give the writer real Heliaxis facts. Drafting stays locked until the required items are in, and the header says ready or drafting locked. The list shows each item with in or missing beside it. By default a page needs these.',
      ],
      points: [
        'A real project near here: a job we did in or near the town, with the town, size in kWp and battery kWh, the month, and a short summary of what we did and found. Real details only.',
        'A photo we have permission to use: a photo link for that project, with the box ticked for Customer gave permission to use the photo.',
        'The local network operator: picked from a list, and filled in for you.',
        'The local council: for town pages, filled in for you.',
        'Prices picked from the packages: ticked from the package list, never typed, and only for solar and battery pages when packages are active and priced. Otherwise the page quotes no prices.',
        'A real review: the customer’s words exactly as written, with a first name, a town and where it was posted. Use one we already hold if there is one.',
        'The author: set once in Settings > Author with a real bio. Until the bio is in, no page can be drafted.',
        'Figures: only for cost guides and comparisons. Give each one a source and the date you checked it, and tick the money box on any pound amount or the draft cannot quote it.',
        'Press Save the proof pack when you have added what you have. You can come back and add more.',
      ],
    },
    {
      title: 'Write the draft and run the checks',
      body: ['Once the proof pack is ready, the writer can draft. Your job is to check it hard, not to trust it.'],
      where: 'Search > Content > the page > Draft and Checks',
      how: [
        'Once the pack is ready, press Write the draft. It takes a minute or two and uses the strongest writing model. One draft is written every two minutes, and none once this month’s AI spending cap is reached. The cost is logged on the page.',
        'Read the whole draft slowly. It should answer the search in its first two sentences, follow the outline, work a worked example where it helps, and date every figure.',
        'Compare each fact with the proof pack: the project town and size, the review wording, the package names and prices. The writer is told to use only proof pack figures, but check anyway.',
        'Look at the Checks card. Each line says pass, blocks or advice. A blocking check must pass before the page can be sent. Advice only suggests.',
        'Fix what blocks. For small wording or title fixes press Edit the draft, change the field, and press Save and check. For bigger problems press Write again, fixing the failed checks (or Write it again) and read the new draft.',
        'When all blocking checks pass, press Send for approval. The page moves to Waiting for approval, and an Approve the page item appears in Needs you for an admin.',
      ],
    },
    {
      title: 'The checks, and the weekly auto-draft',
      body: [
        'Blocking checks stop the page going to approval. Claims: only the credentials we hold are named (MCS, RECC and NAPIT), every price is a picked package price or a figure marked as money, other numbers must be in the proof pack, and nothing from the banned list (in Settings > Content rules) appears. Originality: no more than 30 per cent overlap with our own pages or with the rival pages Search has read. Title: 50 to 60 characters. Description: 120 to 158. Schema: valid structured data. Internal links: at least three. Weekly limit: not past the new-page limit.',
        'Advice checks (Answers first, Length, and Last checked on figures) do not block, but they improve the page. A page that opens with a straight answer and carries dated figures reads better and is cited more.',
        'Every Monday at 09:00 the auto-draft starts the top new pages up to the weekly limit, builds and accepts each brief, fills in the proof it can know for certain (the network operator, the council, package prices and any real 4 or 5 star reviews we hold), and asks you for the rest in Needs you as Add proof for a page. It checks every hour and drafts as soon as the pack is complete.',
      ],
      points: [
        'Mistake: typing a price or a saving to make the check pass. Prices come from the package list. Invented figures break UK advertising rules.',
        'Mistake: pasting a review you paraphrased. It must be word for word, from a real customer.',
        'Mistake: using a stock photo as a project photo. It must be a real install, with permission.',
        'Mistake: naming a credential we do not hold. The claims check blocks it, and NICEIC in particular is not ours.',
        'Mistake: sending for approval when something still looks wrong. An admin has to catch it, and the page goes live the moment they approve.',
      ],
    },
    {
      title: 'A worked example',
      body: [
        'The auto-draft started “home battery installer newport” and Needs you says Add proof for “home battery installer newport”: A real project near here, A photo we have permission to use, A real review. You open the page and see the brief is already accepted.',
        'You open Fill the proof pack. You add a Newport job: town, size, month, and a two sentence summary of what you found on the roof. You paste the photo link and tick the permission box. You paste the customer’s review exactly as written, with their first name and Google as the source. You press Save the proof pack and the header turns ready.',
        'The hourly check drafts the page. You read it, find the battery size matches the project, and see one claim that says “fastest install in the area”. You know that claim is not provable and it is not in the proof pack, so you edit it out in Edit the draft and press Save and check. All blocking checks pass. You press Send for approval, and an admin gets the item in Needs you.',
      ],
    },
  ],

  edit: [
    {
      title: 'Where editing happens, and why it matters',
      body: [
        'A page written in the Content studio lives in two places over its life. Before approval it is a draft held in the studio and is not part of the website. After an admin presses Approve and publish it is written straight into the website and is an ordinary page that you edit in the website editor, Manage CMS.',
        'So polish the wording and facts in the studio before you send the page for approval, using Edit the draft. Do pictures, buttons, layout and anything fiddly in the website editor once it is live, or before approval if your admin has asked for it.',
        'This lesson is the checklist for a page that came from Search. The editing skills themselves are in the CMS guide, so finish its lessons first if you have not.',
      ],
      points: [
        'Where the CMS guide lives: CMS > CMS guide. The lessons to finish are Change words, buttons and pictures and Check before you publish.',
        'Where the page editor lives: CMS > Manage CMS. Blog articles are under CMS > Blog.',
      ],
    },
    {
      title: 'Edit the draft in the studio',
      body: ['Small fixes to a draft are made in the studio before approval. Larger changes belong in the website editor.'],
      where: 'Search > Content > the page > Draft',
      how: [
        'Open the page from Content or from a Needs you item such as A draft needs fixing. Find the Draft card.',
        'Open Edit the draft. You see fields for the title, description and address, and two JSON boxes: the Schema (JSON-LD) and the sections (CMS blocks, or the article fields for a blog). The JSON boxes are technical, so only change wording inside the quote marks and never delete a bracket, comma or quote mark.',
        'Make small changes only: a clearer sentence, a corrected number, a better title. For larger rewrites, press Write it again instead.',
        'Press Save and check. The checks run again and the Checks card updates. Fix what blocks and save again.',
        'If a draft changes while an admin is approving, the approval stops with a message saying to run the checks again. Run them and resubmit.',
      ],
      points: [
        'The title must be 50 to 60 characters and the description 120 to 158 or the check blocks.',
        'The page needs at least three internal links. Use the Links out list on the brief for ideas.',
        'Do not change a published page’s web address without a redirect. Links in emails, adverts and the menu stop working.',
      ],
    },
    {
      title: 'Facts, pictures and buttons',
      where: 'CMS > Facts sheet, CMS > Manage CMS',
      body: ['The Facts sheet is the only source of what a page may say about Heliaxis: credentials, warranties, offers and approved reviews. Read it once before you edit anything.'],
      how: [
        'Open CMS > Facts sheet and read it. If a line on your page says something that is not there, take it out or ask an admin to add it.',
        'Open the page in CMS > Manage CMS. Give every picture slot a real photo and add alt text that says what is in the picture. A real install photo beats a stock photo. AI generated images must never be used as a Heliaxis install.',
        'Check each button label is different and says what the reader gets, such as Get a free quote. Make sure every button goes to a page that matches its label.',
        'Replace any example wording that arrived with a template, such as sample figures or made-up names. Real details only, or delete the section.',
        'Check a Testimonials section: it only shows on the live site if it was filled from the Facts sheet’s approved testimonials. Anything typed in is hidden.',
      ],
    },
    {
      title: 'Page checks and the SEO settings',
      where: 'CMS > Page checks',
      body: [
        'Open CMS > Page checks and find your page. Fix every error. Warnings are worth fixing too, because they are the things that stop a page being trusted.',
        'Then open the page’s SEO settings in the editor (the CMS guide covers them in Get found on Google). Check the title, the description and the address. Keep the title to 50 to 60 characters, put the main search near the front, and keep the description clear and helpful rather than stuffed with keywords.',
      ],
      points: [
        'Mistake: leaving two buttons with the same label and different destinations.',
        'Mistake: leaving an empty picture slot or one without alt text.',
        'Mistake: changing the address of a live page. If you must, set up a redirect first.',
      ],
    },
    {
      title: 'Editing a live page that Search says needs a refresh',
      where: 'Search > Content > Start a page > Refresh a live page',
      body: [
        'Search can also improve a page we already have. In Start a page, the third list is Refresh a live page. Press Refresh beside the page and it compares it with the latest brief and top 10, then shows Suggested edits (a count) rather than writing a new page. Each suggestion says what to add or change.',
        'Make those edits in the website editor, using the link on the page. Publish there, then come back to the page in the studio and press The edits are live: restart the measures. An admin records it. This starts the day 14, 28, 56 and 90 measures again from that moment, so you can see whether the refresh worked.',
      ],
      points: [
        'Refreshes do not count towards the weekly new-page limit.',
        'Always edit in one place at a time. The CMS saves the whole site in one go, so editing in two tabs, or while someone else edits, can undo work.',
        'Mistake: pressing The edits are live before the edits really are live. The measures start from that moment, and you will measure the old page.',
      ],
    },
    {
      title: 'A worked example',
      body: [
        'An admin approves your battery page and it goes live. Looking at it on your phone you notice the hero picture is still a placeholder. You open CMS > Manage CMS, find the page, drop in the real Newport install photo and write alt text: a battery unit fitted on a garage wall. You check the Facts sheet and confirm the warranty line matches.',
        'You open CMS > Page checks and find one warning about a button label that repeats on the page. You change one to Get your battery quote. Then you check the SEO settings and see the description is 112 characters, below the 120 target, so you add a short sentence.',
        'Nothing you changed was a big rewrite, so the page keeps its measures. If you had rewritten the page, you would use Refresh a live page and The edits are live: restart the measures so the numbers would be fair.',
      ],
    },
  ],

  publish: [
    {
      title: 'What approving does',
      where: 'Search > Needs you, then Search > Content > the page > Approve and publish',
      body: [
        'Only an admin or the owner can approve and publish. When you do, the checks run again at that moment. A page is written straight into the website and goes live at once. An article is added through the blog and only that article is published. The page then joins the sitemap, the search engines that support it are told through IndexNow, the Needs you item clears, and the Plan row becomes Published. A day 0 baseline is recorded.',
        'There is no second Publish button. Approving puts the page on the public website straight away, so read it as though a customer is reading it.',
      ],
      how: [
        'Open Needs you and click the Approve the page item. It links straight to the page in the studio.',
        'Read the whole page once more, on a phone-sized screen if you can. Check the Checks card says all blocking checks pass.',
        'Choose one of three. Approve and publish puts it live. Send back sends it to the editor with a note in the box What to change (sent back to the editor). Reject closes it.',
        'If publishing fails part way, the page shows as approved and the button reads Try publishing again. Press it once. If the message says someone else is approving, reload the page and look before pressing again.',
      ],
    },
    {
      title: 'A pre-approval checklist',
      body: ['An admin should be able to answer yes to all of these.'],
      points: [
        'Are the facts true? The project, the review and the prices match the proof pack and the package list.',
        'Is the page safe to publish? Only MCS, RECC and NAPIT are named. No award or ranking claims. No savings or prices that are not in the proof pack.',
        'Does the page answer the search in the first two sentences?',
        'Do the pictures show real Heliaxis work, with alt text?',
        'Are there at least three working internal links, and does the main button go somewhere sensible?',
        'Is there room under the weekly limit? If this week’s limit is reached, new pages can still be drafted and approved but they publish from Monday. Refreshes are not limited.',
      ],
    },
    {
      title: 'After it goes live',
      body: ['Publishing is not the end. Spend a few minutes confirming the page really is live and findable.'],
      where: 'Search > Site health and Search > Content',
      how: [
        'Open the live address in a private window and look at it on a phone. Click the main button and check the form works.',
        'Open Site health and look for the page in the In the sitemap and In Google’s index checks. A new page should be in the sitemap straight away and in Google’s index within days. Site health runs its own index check every day for key pages.',
        'Open Content and find the page under Published and measuring. Read its columns: Live at, Day 0, Day 14, Day 28, Day 90 and Enquiries.',
        'Open Leads and look at By landing page to see enquiries counted for it.',
      ],
      points: [
        'If a key page is not indexed after a few days, Needs you raises a Not in Google’s index item. It closes itself once Google indexes the page.',
        'If the page is wrong after publishing, fix it in the website editor straight away, then check the page again.',
      ],
    },
    {
      title: 'Reading the day 14, 28, 56 and 90 measures',
      where: 'Search > Content > the page > Measures',
      body: ['Each page is measured on a timetable so you can see whether it worked. The Measures card on the page shows each day, its date, best position, impressions, clicks and enquiries.'],
      points: [
        'Day 0, shown as Baseline: the best position, impressions and clicks on the day it went live. The baseline for impressions and clicks is the 28 days before. Every later figure is compared with it.',
        'Day 14: the first look. The Plan row becomes Measuring. Do not judge a new page yet. Google can take weeks to settle.',
        'Day 28 and day 56: the trend. Best position should be improving and impressions should be rising. Enquiries are those that landed on the page since it went live.',
        'Day 90: the verdict. A page has moved when its best position improved by 3 or more places, or it entered the top 100.',
        'Best position is across all the page’s searches. Impressions and clicks come from Search Console for that page, over the 28 days up to that day.',
      ],
    },
    {
      title: 'If it has not moved, and common mistakes',
      body: [
        'A page that has not moved by day 90 is not deleted. It goes back to the Plan as an Improve item and Needs you raises a Page needs a refresh item, due in 14 working days. Pages are improved, not abandoned.',
      ],
      points: [
        'Mistake: judging at day 14. It is too early.',
        'Mistake: approving with a known problem, planning to fix it later. It is live the moment you press the button.',
        'Mistake: editing the page heavily after day 0 without using Refresh. You are then measuring a different page. Use Refresh a live page and The edits are live: restart the measures.',
        'Mistake: expecting enquiries immediately. The Enquiries column only counts enquiries that landed on this page, so it takes time and traffic.',
        'Mistake: forgetting to look. Put a day on the calendar for 14, 28 and 90.',
      ],
    },
    {
      title: 'A worked example: day 28',
      body: [
        'A battery page for Newport went live four weeks ago. On the Content screen, under Published and measuring, you read the row: Day 0 position 14, Day 14 position 12, Day 28 position 8. Enquiries show 2.',
        'That is a page on its way. Position has moved 6 places, which is already beyond the 3 places that count as moved at day 90, and it is in the top 10. You open the Measures card on the page to see impressions and clicks rising too.',
        'You do nothing except note it, and check again at day 56. If it had still been at 14 at day 28, you would read the Competitors card for that search again, open Refresh a live page, and plan edits.',
      ],
    },
  ],

  others: [
    {
      title: 'Local: the map under Google’s results',
      where: 'Search > Local',
      body: [
        'Searches like “solar panels cardiff” show three businesses under a map before any ordinary results. Local shows how we do there. On the 2nd of each month Search checks the most important searches from 25 points in a 5 by 5 grid, about 10 km across, around each first tier area within reach of our address.',
        'Areas further away are marked organic only: the map depends heavily on how far the searcher is from our address, so those areas are won with town pages and reviews instead. Open Which areas get a grid to see the list.',
      ],
      how: [
        'Open Local and find the Map grid card. Pick a search and a centre.',
        'Read the colours: dark green means rank 1 to 3, light green 4 to 10, amber 11 to 20, red not in the top 20, and grey no result came back.',
        'Click a point to see our rank there and the top three businesses at that spot.',
        'Read Average rank, which counts only the points where we are listed in the top 20, and the share of points where we are in the top 3.',
        'Read Our profile against rivals (categories, rating, review count, reviews in the last 90 days, photos, how often reviews are answered), then Reviews: the pace to match, and the Citations checklist.',
      ],
      points: [
        'Mostly red around our own address is a worry. Mostly red far away is normal.',
        'The Citations checklist compares our name, address and phone on each directory against Settings > Business facts. A mismatch weakens local rankings, so fix it at the directory.',
        'Never offer anything in return for a Google review.',
        'Our Business Profile performance card only fills once the Business Profile is connected in Settings > Connections.',
      ],
    },
    {
      title: 'AI answers: do assistants name us?',
      where: 'Search > AI answers',
      body: [
        'More people ask AI assistants “who installs home batteries in Swansea?”. On the 3rd of each month, every active question is asked three times of ChatGPT, Claude, Gemini and Perplexity, because answers vary. For each answer Search records whether Heliaxis is mentioned, whether a heliaxis.co.uk page is cited, the rivals named, the sites cited, and any wrong facts about us. Google’s AI Overviews come from the weekly rankings run.',
        'Everything here is an API sample. It is not every answer that people see, and the consumer apps can answer differently.',
      ],
      points: [
        'This month’s sample tiles: Names us, Cites our site, Wrong facts about us and Failed answers.',
        'Mention share and citation share by engine shows who names and links us. Sites the engines cite most shows where to get listed or written about. Rivals named shows who the assistants prefer.',
        'Wrong facts about us lists things like a credential we do not hold or a wrong phone number. Each raises a Needs you item with the quote. Fix the source of the mistake (a directory, a page) rather than arguing with the assistant.',
        'Questions: the questions asked. Edit or pause any, and use Suggest questions to propose new ones from our key towns and services.',
        'Search Console and Bing AI reports have no feed yet: export each as CSV monthly and upload it here.',
        'Crawler access checks robots.txt lets in Googlebot, Bingbot and the AI assistants’ crawlers.',
        'Never quote an AI mention figure as exact. It is a sample.',
      ],
    },
    {
      title: 'Site health: can Google even find our pages?',
      where: 'Search > Site health',
      body: [
        'A page can only rank if Google can find, read and index it. Site health checks that. The score at the top is out of 100, and the cards list problems by type.',
      ],
      points: [
        'In Google’s index: up to 50 key pages are checked daily with Google’s own URL Inspection. A key page that is not indexed raises a Needs you item.',
        'In the sitemap, Linked from other pages (orphan pages that nothing on our site links to), Canonical links (pages pointing Google at the wrong address) and Structured data (the schema on key pages).',
        'Mobile speed (Lighthouse): a page passes with performance 50 or more and largest paint at or under 4 seconds.',
        'Search and AI crawler access: whether search engines and AI assistants are allowed in.',
        'Site audit findings: the weekly audit’s list of high and medium problems.',
        'Buttons: Run the site audit now and Run the free checks now. The free checks cover sitemap, orphans, canonicals, schema, crawlers, llms.txt and the index check.',
      ],
    },
    {
      title: 'Site health: title and description suggestions',
      where: 'Search > Site health > Title and description suggestions',
      body: [
        'Every Monday the audit suggests better titles and descriptions for pages. Each suggestion shows the current and the proposed text, and you can edit it before you decide.',
        'An editor can approve or dismiss each one. Approve change puts one live. Dismiss drops it. Approve all puts everything waiting live at once, and each one can be put back with Put it back. An admin can set how changes reach the website under How changes reach the website: A person approves every change (the default), Automatic after a few days, or Automatic straight away. Waiting suggestions also appear in Needs you.',
      ],
      points: [
        'Mistake: approving all without reading. A bad title on a key page can cost clicks. Read at least the first few.',
        'Mistake: switching to automatic without a reason. The default, a person approves, is safest.',
      ],
    },
    {
      title: 'Leads: did search bring enquiries?',
      where: 'Search > Leads',
      body: [
        'Leads proves whether search brings work. Every website enquiry is labelled with where the visitor came from, then followed through the CRM. Organic means Google search, Bing search, the Business Profile website link and AI assistants. Other channels are Meta ads, Google Ads, Other websites, Direct or unknown, and Email, phone or WhatsApp. Enquiries from before channel tracking began on 19 November 2026 are labelled Before tracking began.',
      ],
      points: [
        'Tiles: organic enquiries, all enquiries, work won from organic, and website sessions, against the period before.',
        'By channel: enquiries, surveys, quotes, won jobs and their value, per channel. This is where you see whether organic enquiries turn into work.',
        'By page group and By landing page: which service pages, town pages and articles bring enquiries.',
        'Cost per enquiry, last 30 days: organic (the portal’s running costs) against Meta (ad spend). It does not count staff time.',
        'Enquiries: the list, filterable, each linking to the enquiry in the CRM.',
        'Label older enquiries: an admin can label older rows whose source clearly names the channel. Preview shows exactly which rows would change first. Nothing is guessed from missing data.',
      ],
    },
    {
      title: 'Putting the four together: a worked example',
      body: [
        'After a month you open the four screens in turn. Local shows red points to the west of Newport, which you expect, and green around our address. AI answers shows we are named in some answers but not cited, and one wrong fact: a credential we do not hold, quoted from an old directory. You open the directory, fix its listing, and Done the Needs you item.',
        'Site health shows the new Newport page is in the sitemap and indexed, and the title suggestions waiting are sensible, so you approve them. Leads shows two organic enquiries landed on the new page, and one has become a quote.',
        'Each screen gave you one decision, and the numbers fed back into the Plan. That is the loop closing.',
      ],
    },
  ],

  money: [
    {
      title: 'What costs money, and the guards',
      where: 'Search > Settings > Budget',
      body: [
        'Search spends money in two places: DataForSEO (rankings, research, map grids, AI sampling and page reading) and AI writing (drafts and teardown write-ups). Both have caps, and every paid button says what it will cost before it spends anything. Reading and scoring what is already stored is free.',
      ],
      points: [
        'DataForSEO has a monthly cap, $40 by default, set in Settings > Budget. Every paid button refuses if this month’s spend plus its estimate would pass the cap. Only the owner can change the cap or go past it.',
        'Needs you raises a Budget or run problem item when spend is over 80 per cent of the cap, when the balance is low (the default low balance mark is $10), or when a run failed.',
        'AI writing stops when this month’s AI spend reaches the AI cap, which is set under Social > Costs. It resets on the 1st, or the owner can raise it. One draft is written every two minutes.',
        'Run now (the gold button on the rail): opens a dialog saying how many searches it will check on a phone, the estimated cost, and this month’s spend against the cap. It refuses to start if a run is still waiting. Admins and owners only.',
        'Check now, about $0.02: one live check of one search, once per day per person and search, admins only.',
        'Rebuild teardown and Keyword research now: show an estimate first. Re-score now (free) costs nothing.',
      ],
    },
    {
      title: 'Using the paid buttons safely',
      body: ['Each paid button shows its cost first. Practise reading those estimates without spending anything.'],
      how: [
        'Open Settings > Budget. Read this month’s spend by module, the DataForSEO cap and the balance. Only the owner can change them.',
        'Click Run now on the rail. Read the dialog: searches, estimated cost, spend so far. Press Close unless an admin has asked for a run.',
        'Open Plan and look at Keyword research this month. Read the estimate and the steps already done before deciding.',
        'Open Competitors and look for Rebuild teardown. Press it once to see the cost, and cancel unless you need it.',
        'Back on the Overview, find Data health and spend. It shows the same spend and balance at a glance.',
      ],
      points: [
        'If you ever see a message saying a paid action would pass the cap, do not look for a way round it. Ask the owner.',
        'The expected spend each month is a modest part of the cap. If you are nowhere near it, you are not wasting money.',
        'A balance under the low mark means DataForSEO needs topping up. Tell an admin. Searches stop working when it runs out.',
      ],
    },
    {
      title: 'Reports: the numbers that stay put',
      where: 'Search > Reports',
      body: [
        'Reports are the frozen record, so numbers never shift under you. The weekly report is built provisional on Monday at 07:00, and final on Wednesday at 07:00, once Search Console has the weekend’s data (it lags two to three days). A final report is frozen and never rebuilt. It has a short headline, every Overview figure with its change and the 4 week average, winners and losers, leads by channel, and the sources and dates behind it. When final, it is emailed to the people in Settings > Reports and alerts.',
        'The monthly Growth Report is built on the first Tuesday, comparing month on month. If Search Console’s data for the month is not complete, it is built provisional and finalised a few days later. A custom report lets you pick the period, comparison, sections, area tier and service, and save it as a named view.',
      ],
      points: [
        'Outputs: PDF with the Heliaxis header, CSV of every table, and Email to recipients (or Email again).',
        'An admin can rebuild a provisional weekly report with today’s data. A final one cannot be rebuilt. A custom report can be rebuilt with today’s data, which moves its dates on.',
        'Report text is written from the numbers only, and a check rejects any sentence containing a number that is not in the report.',
        'The archive lists every past report, newest first.',
      ],
    },
    {
      title: 'Good habits: a week that works',
      body: ['A steady routine matters more than any single clever move. This is a week that works, in the order the schedule delivers things.'],
      points: [
        'Monday: read the Overview and open Needs you. Do the most urgent item.',
        'Tuesday: fill in proof packs for pages the auto-draft started.',
        'Wednesday: read the final weekly report.',
        'Thursday: review drafts and approve one or two good ones. Run the checks again before sending.',
        'Friday: look at pages that are 14 or 28 days old and note what moved.',
        'Once a month: look at Settings > Setup checklist, the Search Console manual actions and security issues reports, and the Budget.',
        'The limit on new pages a week is a feature. Pages with real proof outrank a pile of thin ones, and Google penalises mass-produced pages.',
      ],
    },
    {
      title: 'Mistakes and how to recover',
      body: ['Everyone makes these mistakes once. Each one has a way back.'],
      points: [
        'Pressing Run now to look busy: it spends money for no new insight. Wait for Sunday night.',
        'Raising the cap because a button refused: ask why spend is high first. Check Settings > Budget by module.',
        'Dismissing a Needs you item as Not relevant without a reason: you must give one, and it stays closed for 30 days, so make sure it is true. Use Snooze for a week if you just need time.',
        'Approving a page you did not read: it is live. Fix it in the website editor straight away and, if it is badly wrong, tell the owner.',
        'Letting proof packs pile up: the auto-draft cannot write without them, so the week’s pages are lost.',
        'Not checking Settings > Setup checklist: if Search Console or the sitemap is not connected, the numbers are empty and nothing explains why.',
      ],
    },
    {
      title: 'A worked example: spending safely',
      body: [
        'The Overview shows DataForSEO at 83 per cent of the cap with ten days of the month left, and Needs you has a Budget or run problem item. You open Settings > Budget and see this month’s spend by module. The keyword research and one large teardown rebuild took most of it.',
        'Nothing is wrong, but a Run now would pass the cap. You decide not to run anything until the 1st, since the Sunday run has already given you this week’s rankings. You mark the item Snooze, and tell the owner so they can decide whether to raise the cap next month.',
        'You have used the guards as intended: you read the estimate, you did not look for a workaround, and you kept the weekly loop running on schedule.',
      ],
    },
  ],
};
