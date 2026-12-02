/**
 * The teaching text for each lesson of the CMS guide: what the screen is, how to use it step by step, how to read what you see,
 * what goes wrong and how to recover, and a worked example. It is read before the tick-off steps in cms-guide.ts.
 * Labels here are copied from the real screens (AdminShell, cms-engine, Facts sheet, Page checks, Help pages). If a screen changes,
 * change the lesson that names it.
 */
import type { Section } from './cms-guide';

export const CMS_LEARN: Record<string, Section[]> = {
  rules: [
    {
      title: 'What Manage CMS is, and why these rules exist',
      where: 'CMS > Manage CMS',
      body: [
        'Manage CMS is the tool that builds heliaxis.co.uk. Every page a customer sees, from the home page to a solar panels page, is made here as a stack of sections: a hero banner, a grid of features, an FAQ, a quote form and so on. The editor saves your work as you go, but saving is not the same as being live. Nothing reaches the public website until someone presses Publish.',
        'That gap between saved and live is a safety net, and it is also the source of the four golden rules. Each rule protects against one thing that can hurt the business: putting unfinished work live, losing a colleague\'s work, saying something untrue, and trusting a draft that nobody checked.',
        'You do not need to memorise the screens yet. You need to know the rules well enough that you stop and check whenever one of them applies.',
      ],
    },
    {
      title: 'Rule 1: publishing puts the whole website live',
      where: 'CMS > Manage CMS, then Publish in the editor toolbar',
      body: [
        'When you press Publish you are not publishing the page you are looking at. You are publishing the whole website: every page in the CMS, every unfinished draft, every menu change, and every blog article, including ones still marked Draft or Scheduled on the Blog page.',
        'So the habit is simple. Before you publish anything, look at two places: the Draft pages list on the dashboard, and the Blog page. If something is in there that should not go out yet, deal with it first (finish it, or delete it).',
      ],
      points: [
        'Anyone with the Website CMS tick can publish. Agree in the office who publishes, and when.',
        'A page you edited yesterday and forgot about goes live with everything else.',
        'Pressing Publish twice does nothing extra: it is the same whole-site send.',
      ],
    },
    {
      title: 'Rule 2: one person, one tab',
      body: [
        'The whole site is stored as a single document. When you save, you replace that document with your copy. If a colleague also has the editor open and saves a minute later, their copy replaces yours, and your changes are gone. The same happens if you have the CMS open in two tabs: the tab you forgot about can save over the tab you are using.',
        'Nothing warns you when this happens, so the protection is a habit: say out loud in the office when you are about to edit, keep the CMS open in one tab only, and close it when you are done.',
      ],
      points: [
        'Blog actions such as Schedule, Unschedule, Unpublish and Delete change the saved website immediately. An editor left open in another tab can quietly undo them with its next save.',
        'Bulk page creation and AI page writing take minutes. Do not edit anything elsewhere while they run.',
      ],
    },
    {
      title: 'Rules 3 and 4: only true words, and read what the AI writes',
      body: [
        'Rule 3 is about truth. Nothing goes on a page unless it is true and we can prove it. That rules out invented prices, savings, reviews, star ratings, customer counts, install counts and years in business. The only credentials we may name are MCS, RECC, NAPIT, TrustMark, SSIP, ISO 9001 and ISO 14001. If a page names any other body, it is wrong: remove it. NICEIC, for example, is not ours.',
        'Rule 4 is about the AI. It writes fast and sounds sure of itself, but it can get a fact wrong, and it can copy the shape of a template, including example figures. Read every word before it goes near Publish, and treat each number as guilty until you have checked it.',
        'Fake or unprovable claims break UK consumer and advertising rules, and a false credential costs trust the moment a customer checks it. A shorter page where everything is true is always better than a longer page with one wrong claim.',
      ],
      example: 'You open a landing page from a template and the hero says it was rated highly by hundreds of customers, with a star score. None of that came from us: it is example wording that arrived with the template. The correct move is to delete the rating row or leave it empty until the numbers are verified, then carry on checking the rest of the page the same way.',
    },
    {
      title: 'Mistakes and how to recover',
      body: ['Most first-week mistakes fall into three groups, and each has a calm fix.'],
      points: [
        'You published something you should not have: edit or delete the page, then publish again straight away. Tell the owner what went live and for how long.',
        'You think a colleague\'s work was wiped out: ask them to reload the editor and check. Their last saved version may still be recoverable, so do not keep saving over it.',
        'You are not sure a fact is true: leave it out and ask the owner. Nothing on the website is urgent enough to publish something untrue.',
      ],
    },
  ],

  around: [
    {
      title: 'The two screens: dashboard and editor',
      where: 'CMS > Manage CMS',
      body: [
        'Manage CMS has two screens. The dashboard is the list of every page on the site. The editor is where you change one page. You move between them all day, so it helps to know exactly what each one is for.',
        'The editor needs room, so use a computer or tablet. On a phone, the card on the main dashboard says Best on a tablet or computer.',
        'If a menu item is missing for you, you probably do not have the right tick. An admin gives access on the Users page, under Portal access. The Website CMS tick gives you Manage CMS and Blog.',
      ],
    },
    {
      title: 'Reading the dashboard',
      where: 'CMS > Manage CMS',
      body: ['The dashboard is headed Website. Read it from top to bottom.'],
      how: [
        'At the top is a row of counts and shortcuts: Website pages, AI blogs, Enquiries, Analytics and View live site. AI blogs opens the Blog page.',
        'Under Create are the buttons for starting a page: + New page, + Landing page, + Case study, + From template and + Bulk pages. Lesson 4 covers them.',
        'Under Your pages, use the search box (Search by title or path...) or press the / key to jump to it. The drop-down next to it filters by All pages, Home, Landing, Case study or Page.',
        'Below that the pages are split into Live pages and Draft pages. Each card shows how many sections the page has, with Edit page, Preview and Delete buttons.',
        'Further down, Leads & form submissions shows the three newest enquiries, and Site & admin has Image library, Brand logos, Mega menu, Blog, Analytics and Click heatmap.',
      ],
      points: [
        'Live pages have been published at least once. Edits made since are saved but not live.',
        'Draft pages have never been published. They are not on the public website, but the next publish will put them there.',
        'Blog articles are not in the page list at all. They live under CMS > Blog.',
      ],
    },
    {
      title: 'Reading the editor',
      where: 'CMS > Manage CMS > Edit page',
      body: ['Click Edit page on any card to open the editor. It has three parts.'],
      how: [
        'Along the top is the toolbar. On the left, Heliaxis takes you back to the dashboard. In the middle, the page name is a menu for jumping to another page. On the right are the save status, Save, the three-dot menu, Preview and Publish.',
        'On the left of the screen are three tabs: Sections, Images and SEO. Sections shows the page layout as a list; pick a section and its settings appear underneath, headed Edit: and the section\'s name.',
        'On the right is the live preview. Above it, Desktop and Mobile show the page at each size. You can type straight into the preview.',
        'The three-dot menu holds New page, Save as template, AI page builder, Export data and Export HTML.',
      ],
    },
    {
      title: 'Saved is not live',
      body: [
        'Look at the top right of the editor while you work. It says Saving to Supabase... and then Saved to Supabase. That means your change is stored safely. It does not mean customers can see it.',
        'This is the single most important idea in the CMS. A page can be saved a hundred times and still not be on the website. It goes live only when someone presses Publish, and then the whole site goes with it.',
      ],
      points: [
        'If you try to close the tab before a save finishes, your browser warns you. Listen to it.',
        'Looking around is safe. Clicking Heliaxis to go back to the dashboard changes nothing.',
        'Be careful in the three-dot menu and with the x on a section: those actions change things.',
      ],
    },
    {
      title: 'Worked example: find the Battery backup page',
      body: [],
      example: 'You are asked to check the Battery backup page. On the dashboard you type battery into the search box and press Enter. The card appears under Live pages, which tells you it has been published before. You click Edit page. The editor opens on the Sections tab: the first item in the list is the hero. You press Mobile above the preview to see the hero on a phone, then Desktop to come back. You click the page name in the toolbar and choose another page from the menu to see how fast you can jump around. Finally you click Heliaxis to return to the dashboard. You have changed nothing, and nothing needs publishing.',
    },
  ],

  edit: [
    {
      title: 'Pages are stacks of sections',
      where: 'CMS > Manage CMS > Edit page > Sections tab',
      body: [
        'Every page is a stack of sections from top to bottom: a hero, a Trust bar, a Grid section, Image + text, an FAQ, a Quote form, a Site footer and so on. You edit a page by changing what is inside each section, and by adding, moving or removing sections.',
        'In the Sections tab the layout list shows the page from top to bottom. Click a section in the list and its settings open underneath, headed Edit: and its name, with a box for each piece of text, each button link and each picture.',
        'Always practise on a page of your own, not a real one. Make one called Practice page and your name, and delete it when you finish.',
      ],
    },
    {
      title: 'Changing words and gold highlights',
      body: ['There are two ways to change text, and you can use both on the same page.'],
      how: [
        'Click any heading, paragraph or button text in the preview and type. Press Enter to finish a one-line piece of text.',
        'Or pick the section in the Sections tab and type into the box for that piece of text.',
        'To make words gold in a heading, wrap them in double asterisks, like **this**. For example, Cut your bills with **Welsh sunshine.** shows the last two words in solar gold.',
        'Watch the top right change to Saving to Supabase... and then Saved to Supabase.',
      ],
      points: [
        'Use plain words and short sentences. Customers read these pages on phones.',
        'Do not type a price, a saving or a customer count unless you have checked it is true.',
      ],
    },
    {
      title: 'Buttons and where they go',
      body: [
        'Every button needs a place to go. The main button on a page should go to /free-solar-quote, so that every enquiry is counted in one place. The wording is Get my free solar quote, and battery and heat pump pages may say Get my free quote.',
      ],
      how: [
        'Right-click the button in the preview. A Button link box opens.',
        'Type the link, for example /free-solar-quote, then click Save link (or press Enter).',
        'Or click Get a quote, Funding, Contact or Blog in that box to use that link straight away.',
        'You can also use the section\'s link field in the Sections tab, which has a list of pages and page sections to pick from.',
      ],
      points: [
        'A button pointing at #quote on a page with no quote form opens the quote form in a pop-up on the live site. Still set every link properly.',
        'A link to a page that does not exist is an error in the page checks, and will stop the page publishing.',
      ],
    },
    {
      body: [],
      title: 'Pictures, spacing and moving sections',
      how: [
        'Pictures: pick a section that has a picture, then use Choose (from the image library), Upload or Clear next to it. In Image + text and Install gallery sections you can also drag the photo in the preview to move it in its frame, and scroll to zoom.',
        'Alt text: open the Section SEO card under the picture. In Image SEO & metadata, write Alt text that describes what the picture shows, then click Save & use in section. Tick Decorative image instead only if the picture is pure decoration.',
        'Add a section: click + Add section at the bottom of the layout list and pick one. A section you click is added at the very bottom of the page, below the footer. Drag it by its handle (the two columns of dots) up to where it belongs.',
        'Move a section: drag it by the same handle, higher or lower in the list.',
        'Spacing: each section\'s settings end with Spacing: Pad top (px), Pad bottom (px), Margin top (px) and Margin bottom (px). Change one number and the preview moves.',
        'Delete a section: click the x on it in the list, then Delete section. This cannot be undone, so only practise it on your own page.',
      ],
    },
    {
      body: [],
      title: 'Traps: template wording, testimonials, ratings and the footer',
      points: [
        'Example content. Some sections and templates arrive with example figures, sample prices and made-up customers. Replace every one with a real detail, or delete the section.',
        'Testimonials. A Testimonials section is hidden on the live site unless it was filled with the Use approved testimonials button from the facts sheet. Only an admin adds approved testimonials, with the customer\'s permission. Never type in a review a customer did not write.',
        'The hero rating row. It only shows when you fill in the rating, where it comes from (for example Google), and the install figure with what it counts. Nothing is filled in for you. Leave it empty until the figures are verified.',
        'The footer. Each page has its own Site footer section. Changing it on one page does not change the others.',
        'Two people editing at once. Whoever saves last wins. One tab, one person.',
      ],
    },
    {
      title: 'Worked example: change the Battery backup hero',
      body: [],
      example: 'You open the Battery backup page and click the hero in the layout list. The headline reads Keep your lights on when the grid goes off. You click it in the preview and change it to Keep the lights on when the grid goes **down.** The last word turns gold. You right-click the hero button, check the Button link box shows /free-solar-quote, and click Save link. You look at the hero rating row: it is empty, so you leave it empty. You click Mobile to check the headline does not wrap awkwardly, then watch the status show Saved to Supabase. The change is saved and is not on the website until someone publishes.',
    },
  ],

  create: [
    {
      title: 'Six ways to start a page',
      where: 'CMS > Manage CMS > Create',
      body: [
        'Every new page starts as a draft. Nobody outside the office sees it until the website is published. The route you choose decides how much of the page you have to write yourself, so pick the one that fits the job.',
        'The Create row on the dashboard has + New page, + Landing page, + Case study, + From template and + Bulk pages. + New page then offers Blank page, AI page builder and Bulk create. Inside the editor, the three-dot menu also has New page.',
      ],
      points: [
        'Blank page: an Untitled page with a hero and footer. For something you will build section by section.',
        '+ Landing page: a gallery of 15 campaign layouts (residential solar, battery storage, grants, EV charging, care homes and more). Scroll the previews, then Use this.',
        '+ Case study: a gallery of 3 layouts for a real finished job. Only with the customer\'s permission.',
        '+ From template: layouts saved earlier with Save as template. If there are none, it says No saved templates yet.',
        'AI page builder and + Bulk pages: for admins only.',
      ],
    },
    {
      body: [],
      title: 'Blank pages, templates and the unique-name rule',
      where: 'CMS > Manage CMS > three-dot menu > New page',
      how: [
        'In the editor, click the three-dot menu, then New page.',
        'Type a Page title. The URL slug (the web address, such as /solar-panels-cardiff) fills itself in; you can change it.',
        'Click Create page. The page opens empty. Add sections with + Add section.',
      ],
      points: [
        'No two pages can share a title or a URL slug. The editor tells you if one is taken.',
        'Only one page can be the home page (slug /). Addresses under /blog/ are kept for blog articles.',
        'Templates copy the sections, words, pictures and theme, but not the SEO settings. Saved templates cannot be renamed or deleted in the CMS, so name them clearly.',
        'Landing-page and case-study layouts arrive full of example figures and made-up customers. Replace them with real details or delete them before publishing.',
      ],
    },
    {
      title: 'The AI page builder (admins only)',
      where: 'CMS > Manage CMS > + New page > AI page builder',
      body: [
        'The AI page builder writes one page from a description. It reads the top-ranking pages on the topic, then writes the sections and a search title and description. It writes only from the Facts sheet, adds the quote form and accreditation logos itself, and leaves out Testimonials, case studies and gallery sections until real approved ones exist. The more you tell it, the better the page.',
      ],
      how: [
        'Open the builder from + New page, or from the three-dot menu in the editor.',
        'In What should this page cover? describe the page in a sentence or two: the topic, the points to cover and the call to action.',
        'Fill in the brief: Type of page (Service or information page, Ad landing page, Guide, Case study or Area page), Who is it for? (Homeowners, Businesses or Both), The service it is about, Search phrase to rank for (optional) and The reader\'s biggest doubt (optional). Ad landing pages also ask for the ad\'s promise and where the traffic comes from. Area pages ask for the area. Case studies ask for an approved case study from the facts sheet.',
        'Under Where should it go? choose Add to the current page or Create a new page, and give the New page title.',
        'Click Generate page and keep the window open: it can take up to about two minutes.',
        'Read the Page checks on this draft line. Errors must be fixed before the page can publish.',
        'Click Regenerate for another go, or Insert (it shows how many sections) to add them. With Add to the current page they land at the very bottom, so drag them up into place.',
      ],
    },
    {
      body: [],
      title: 'Bulk pages (admins only)',
      where: 'CMS > Manage CMS > + Bulk pages',
      how: [
        'Click + Bulk pages. A list of 20 content briefs appears. Any whose page already exists says already exists and cannot be ticked.',
        'Tick the briefs you want, or Select all new.',
        'Click the Generate button (it says how many pages). Each page takes a minute or two. Its line shows Queued, Writing..., then a tick with the number of sections, or a cross with the reason.',
        'Stop after current ends the run once the page being written is done.',
        'Find each new page under Draft pages and review it.',
      ],
      points: [
        'Keep this the only CMS tab open while it runs. A save from another tab could undo the new pages.',
        'Do three or four pages in a sitting, in this order: solar and battery, battery storage, adding a battery to existing solar, battery backup. Then heat pumps, EV chargers, whole-home energy, and the commercial and sector pages.',
      ],
    },
    {
      title: 'After it is created: always review',
      body: [
        'A generated page is a first draft, never a finished page. Open it, read it from top to bottom, work through the checklist in lesson 6, and open its SEO tab to check the title, description and slug. Do not publish it until it passes.',
      ],
      example: 'An admin needs a Battery backup page. They open the AI page builder and set Type of page to Service or information page and Who is it for? to Homeowners. For The service it is about they type Home battery backup, for the search phrase solar battery backup power cut, and for the reader\'s biggest doubt Will it still work when the grid goes down? They click Generate page, wait about two minutes, and see Page checks on this draft report one error: a button points to a page that does not exist. They click Insert, drag the new sections above the footer, fix the link, and leave the page as a draft for review.',
    },
  ],

  seo: [
    {
      title: 'What the SEO tab does',
      where: 'CMS > Manage CMS > Edit page > SEO tab',
      body: [
        'SEO is how your page shows up in Google results and how AI assistants decide what it is about. The SEO tab, headed Page settings and the page\'s name, holds the settings that control that. They save as you go and go live at the next publish.',
        'Google shows a title, an address and a short description for each page. Those come from the settings below, not from the page body. Getting them right is the cheapest improvement you can make to any page.',
      ],
    },
    {
      body: [],
      title: 'The settings, one by one',
      points: [
        'Page title: the page\'s name in the CMS. It must be unique. Changing it also changes the URL slug to match, except on the home page.',
        'Page title (SEO): what Google shows. About 50 to 60 characters, main phrase first, for example Solar Panels Cardiff. Do not add | Heliaxis: the website adds the name for you, so typing it makes it appear twice.',
        'Meta description: the short text under the title. About 120 to 155 characters. Say what the page offers and give a gentle reason to click, such as a free survey.',
        'URL slug: the web address after heliaxis.co.uk, lower case with hyphens, for example /solar-panels-cardiff. It must be unique. Keep it short and clear.',
        'Hide from search engines (noindex): leave unticked for real pages. Tick it on practice pages so Google can never list them.',
        'Page type, Theme (Light or Dark), Social share image URL and Canonical URL are also there. The live site uses the title, description and noindex; the social share image and canonical URL are saved but not used by the live site yet.',
      ],
    },
    {
      body: [],
      title: 'Step by step: set up a page',
      how: [
        'Open the page in the editor and click the SEO tab.',
        'Write the Page title (SEO) with the main phrase first, no | Heliaxis, aiming for 50 to 60 characters.',
        'Write the Meta description, aiming for 120 to 155 characters.',
        'Check the URL slug. On a new page it follows the Page title, so tidy it into something short.',
        'On a practice page, tick Hide from search engines (noindex).',
        'Go through each section\'s pictures and check each has Alt text in its Section SEO card, or is ticked Decorative image.',
      ],
    },
    {
      title: 'The SEO dashboard and writing for machines',
      where: 'CMS > SEO and AI report',
      body: [
        'Every Monday the SEO dashboard checks every page for missing, short or long titles and descriptions, writes better ones, and lists them under Waiting for you. You can read a suggested title and description there, edit it if you can improve it, and press Approve change when you are happy. Approved changes go live straight away, so read before you approve.',
        'Write for readers and for machines at the same time. Put the answer in the first sentence or two, use plain words and real headings, and keep important words as text, because Google cannot read words that are only inside a picture.',
      ],
    },
    {
      body: [],
      title: 'Mistakes and the page checks',
      points: [
        'Renaming a live page or changing its URL slug changes its address once published. Links to the old one in emails, adverts or the menu stop working, so update them too.',
        'The page checks warn when the search title is outside 50 to 60 characters (with the brand added), or the description is outside 120 to 160. These are warnings: they do not stop publishing, but fix them.',
        'A missing Alt text on a picture is an error and stops a new or changed page publishing.',
        'Do not stuff the same phrase into the title again and again. Say it once, clearly.',
      ],
      example: 'You are tidying the Battery backup page. Its Page title (SEO) says Battery Backup for Homes in South Wales | Heliaxis. You delete the | Heliaxis part because the site adds it, and shorten it to Home Battery Backup for Power Cuts. The Meta description is empty, so you write: Keep your fridge, lights and broadband running in a power cut. Book a free survey to see what a home battery could back up. You leave the URL slug alone because the page is live and links already point to it.',
    },
  ],

  check: [
    {
      title: 'Why the checklist exists',
      where: 'CMS > Facts sheet and CMS > Page checks',
      body: [
        'The checklist in this lesson is the thing you do for every page, every time, before anyone presses Publish. It exists because the mistakes it catches cost trust, and some of them break consumer-protection and advertising rules. A page with a made-up star rating or a false credential can do real harm within minutes of going live.',
        'You are not the only protection. The CMS has two tools that check pages against the facts about Heliaxis: the Facts sheet and Page checks. They catch many problems, but they cannot read the page the way a person does, so you still do the twelve checks.',
      ],
    },
    {
      title: 'The Facts sheet: the single source of truth',
      where: 'CMS > Facts sheet',
      body: [
        'The Facts sheet is everything a page is allowed to say about Heliaxis. The AI page builder only uses what is here, and the page checks compare every page against it. Anyone with the Website CMS tick can read it; only an admin can change and save it.',
        'It is arranged in sections: The business (name, where we work, phone, opening hours, response promise, towns we cover), Review rating, Accreditations, Warranties, Funding and offers, Approved testimonials, Approved case studies and Other. A Still to fill in box at the top lists anything that is missing.',
      ],
      points: [
        'The review rating stays hidden on every page until it is ticked as verified, and a value and platform are filled in.',
        'An offer may only be mentioned if it is on the sheet, in date, and checked by a person. An offer that has ended is flagged on every page that still mentions it.',
        'A case study counts only once the customer has agreed to be featured.',
        'If you need a fact added or changed, ask an admin. Do not work around it by typing the claim into a page.',
      ],
    },
    {
      title: 'Page checks: what it tests and how to read it',
      where: 'CMS > Page checks',
      body: [
        'Page checks tests every page saved in the editor against the Facts sheet. At the top are three counts: how many pages are blocking Publish, how many errors and how many warnings. Each page is listed with its name, its address, a draft tag if it is a draft, and its own error and warning counts. Open one to see the list of problems.',
        'An error on a new or changed page stops it publishing and shows a tag that says blocks Publish. A warning does not stop anything, but is worth fixing. Pages that are already live and unchanged never block anything.',
      ],
      points: [
        'Errors include: placeholder or sample text, a page with no way to get in touch, a button to a section or page that does not exist, a picture with no alt text, a rating, count or years-in-business claim not on the sheet, a money figure not on the sheet, a credential not on the sheet, an unapproved testimonial or case study, and an expired offer.',
        'Warnings include: a warranty with no word saying whose it is, steps or grid counts that leave a gap, vague button labels such as Learn more, place names in the headline, no introduction after the hero, no proof section, and search titles or descriptions outside the best length.',
        'If the checks themselves cannot run, the page says so and publishing is not blocked by it. Try again in a moment.',
      ],
    },
    {
      body: [],
      title: 'The twelve checks, and how to work through them',
      how: [
        'Read the whole page top to bottom in the preview, on Desktop and on Mobile.',
        'Check every figure is true and provable. No invented prices, savings, payback periods, grant amounts or percentages.',
        'Check there are no star ratings, review scores, customer or install counts, years in business or awards unless the owner has confirmed they are true and can prove them.',
        'Check the only credentials named are MCS, RECC, NAPIT, TrustMark, SSIP, ISO 9001 and ISO 14001, and that each is explained. ISO 9001 is a certified quality management system and ISO 14001 a certified environmental management system. Neither certifies the installation itself.',
        'Check the area is described as South Wales and the South West, and only towns we really cover are named.',
        'Check the phone number is 01633 965205 and any opening hours are Monday to Friday 8am to 6pm and weekends 10am to 3pm.',
        'Check there is no Testimonials section left over, no sample wording and no made-up names.',
        'Check the main button says Get my free solar quote (battery and heat pump pages may say Get my free quote) and goes to /free-solar-quote.',
        'Check photos are real, used with permission, with no names, house numbers or number plates, and every picture has Alt text.',
        'Check nothing says Untitled, nothing is cut off, and the SEO tab has a title, description and URL slug.',
        'Check any saving or payback is described as an estimate that depends on the property, with its assumptions beside it.',
        'Ask a second person, or the owner, to read it. Then open CMS > Page checks and confirm the page has no errors.',
      ],
    },
    {
      body: [],
      title: 'Mistakes and recovery, with a worked example',
      points: [
        'Not sure whether a claim is true? Leave it out and ask the owner.',
        'The checks flag something you believe is correct? The fact probably is not on the Facts sheet yet. Ask an admin to add it, with proof, rather than rewording around the check.',
        'Do not read only the headline. Errors hide in FAQ answers and in small print.',
      ],
      example: 'You open Page checks and see the Battery backup page tagged blocks Publish with two errors. The first says A rating or review claim with nothing on the facts sheet behind it, and quotes a sentence about customers rating the service highly. The second says a button goes to a section that is not on this page. You edit the page: you delete the rating sentence, and change the button link to /free-solar-quote. You go back to Page checks, reload it, and the page now shows no errors. It still needs a second pair of eyes before anyone publishes.',
    },
  ],

  publish: [
    {
      title: 'Preview first, then publish',
      where: 'CMS > Manage CMS > editor toolbar',
      body: [
        'Preview shows exactly how a page will look without publishing anything. Publish is the step that makes every saved change real. Learn both before you press either on a real page.',
        'Click Preview in the editor toolbar, or Preview on a page\'s card on the dashboard. The page opens in a new tab. The website\'s top menu and thin top bar are not part of the preview, so check those on the live site after publishing.',
      ],
    },
    {
      body: [],
      title: 'The Publish box, and what Publish now does',
      where: 'CMS > Manage CMS > editor toolbar > Publish',
      how: [
        'Click Publish in the editor toolbar. The box headed Publish to your site opens.',
        'Find Will go live at: it shows the address the page will have. Click Preview before publish if you want one last look.',
        'The box also has Download data (JSON), which saves a copy of the whole site\'s content to your computer, and a Page checks link.',
        'Click Publish now. Wait for Published, live on your site, then click View live page to check it.',
      ],
      points: [
        'Publish now sends the whole website live: every page, draft, menu change and blog article.',
        'After publishing, every page moves from Draft pages to Live pages on the dashboard.',
        'On the training course you stop at this box and close it. You do not click Publish now on a practice page.',
      ],
    },
    {
      title: 'Before you publish: the pre-flight check',
      body: ['Run these before pressing Publish now, every time.'],
      how: [
        'On the dashboard, count the pages under Draft pages. Every one goes live. Is each one ready? If not, finish it or delete it.',
        'Open CMS > Blog and check no article marked Draft or Scheduled is one that should not go out.',
        'Open CMS > Page checks and look at the first count: pages blocking Publish.',
        'Confirm with the team that nobody else is editing.',
      ],
    },
    {
      title: 'When Publish stops with a list of problems',
      where: 'Publish box > page checks',
      body: [
        'If the page checks find errors on a new or changed page, Publish stops and lists each page and each problem. This is the publish gate working as intended. Fix what each line says, or delete the page, then publish again. The full list, including warnings, is on Page checks.',
        'Admins have one more option: Publish anyway. It publishes every page listed exactly as it is, but the admin must first type a reason of at least 10 characters into the box, and the reason is kept on record. Use it only when you are certain the page is safe, for example a claim that is true but not yet on the Facts sheet. Better still, add the fact to the sheet first.',
      ],
      points: [
        'You must be signed in as an approved admin to publish. If you see that message, sign in again and retry.',
        'Publish payload too large means too many big pictures. Upload fewer or smaller ones, then publish again.',
        'Pages are drawn in your browser when you publish, so it has to be done from the CMS screen. An AI assistant or a command-line tool cannot do it for you.',
      ],
    },
    {
      body: [],
      title: 'After publishing: check it is live',
      how: [
        'Open the live address in a private window, so you see what a visitor sees.',
        'If you still see the old version, hard-refresh the page.',
        'Look at it on a phone.',
        'If you changed the menu or top bar, check the live home page too. If you deleted a page, remember it stays on the live site until a publish happens.',
      ],
      example: 'You have finished fixing the Battery backup page and Page checks shows no errors. On the dashboard you count two other pages under Draft pages and agree with a colleague that both are ready. You open the Blog page: one article is Scheduled for next week, and you agree it can go out early. You open the Publish box, click Preview before publish, then Publish now. You wait for the Published message and click View live page. In a private window the new hero is there. You then look at it on your phone, and tell the office the site has been published.',
    },
  ],

  blog: [
    {
      title: 'What the Blog page is',
      where: 'CMS > Blog',
      body: [
        'The Blog page (headed AI Blog) lists the articles on heliaxis.co.uk/blog. Articles use a fixed article layout and are edited like any other page, but they are kept off the dashboard\'s page list so they do not get mixed up with website pages. Their addresses always start /blog/.',
        'At the top are three counts: Drafts, Scheduled and Live. Below them is a search box (Search title or slug...) and filters for All, Drafts, Scheduled and Live. The list shows 10 at a time.',
      ],
    },
    {
      title: 'Reading an article line',
      body: ['Each article shows its title, its address (such as /blog/solar-for-cardiff-homes) and a badge.'],
      points: [
        'Draft: not on the website yet.',
        'Scheduled, with a date: set to go live by itself at that time.',
        'Live: on the website now.',
        'Buttons: Edit opens it in the CMS editor. Then Schedule (for drafts), Unschedule (for scheduled ones) or View (for live ones, which opens it on the website). The three-dot menu has Preview, Publish now or Unpublish, and Delete.',
      ],
    },
    {
      body: [],
      title: 'Check and preview an article',
      how: [
        'Click Edit on a draft and read it from start to finish. Check every figure and claim. Some ready-written articles carry notes listing figures that need checking before they go live.',
        'Check its main button goes to /free-solar-quote, so every article leads the reader to a quote.',
        'Back on the Blog page, click the three-dot menu on its line, then Preview. A bar says Preview, not published. Use Back to articles to return.',
        'Admins can use Load the written drafts to bring in the ready-written articles. They arrive as drafts, not live.',
      ],
    },
    {
      title: 'Schedule, publish, unpublish and delete',
      body: [
        'Scheduling, unscheduling, unpublishing and deleting need an admin. Anyone with Website CMS can still edit, preview and use Publish now.',
      ],
      how: [
        'To schedule: click Schedule on a draft. Pick the Date on the calendar (or Today or Tomorrow) and the Time (Hour, Minute, AM or PM). Click Confirm schedule. The time must be at least 30 seconds away, and the badge changes to Scheduled and the date.',
        'To cancel a schedule: click Unschedule, then Unschedule again. It goes back to being a draft.',
        'To take an article off the website: three-dot menu, Unpublish, then Unpublish. It becomes a draft you can edit and publish again later.',
        'To remove it for good: three-dot menu, Delete, then Delete. It is removed from the CMS and the website, and cannot be undone.',
      ],
      points: [
        'Close any other open CMS editor before you do any of these. They change the saved website immediately, and an editor left open elsewhere can quietly undo them with its next save.',
      ],
    },
    {
      body: [],
      title: 'Traps that catch everyone once',
      points: [
        'Edit after scheduling: a scheduled article goes live exactly as it was when you scheduled it. If you edit it afterwards, click Unschedule and schedule it again, or your changes will not be in the live version.',
        'Publish early: if anyone publishes the website before the scheduled time, the article goes live with it, early.',
        'Unpublish is not forever: the next time anyone publishes the website, every article goes live again, including ones you unpublished. To keep an article off for good, delete it.',
        'Scheduled articles go live when the scheduled-publish check next runs, so one can appear a little after its time. If it is still Scheduled well after, tell an admin.',
        'Writing new articles (admins): in New article describe the topic and click Generate. When it says Draft ready, check the Page title and the Slug (URL), then Create CMS page. Close any other open CMS editor first. If Generate is greyed out with a note about an API key, AI writing is not set up yet.',
      ],
      example: 'You are asked to get an article out next Tuesday at 9am. You click Edit and read it through. One sentence quotes a price you cannot prove, so you delete it. You close the editor, return to CMS > Blog and use the three-dot menu, Preview, to check it. Everything is fine, so you click Schedule, pick Tuesday and 9:00 AM, and click Confirm schedule. You notice a typo on Monday. You edit it, then click Unschedule and Schedule again, so the corrected version is the one that goes out.',
    },
  ],

  assets: [
    {
      title: 'One shared image library',
      where: 'CMS > Manage CMS > Site & admin > Image library',
      body: [
        'Every picture on the website comes from one shared image library (the page is headed Media library). Uploading resizes and compresses pictures for you, and you can pick several files at once. Because the library is shared, a change to it affects every page that uses the picture.',
        'You can upload in three places: the Image library page (click + Upload), the Images tab in the editor (Upload image(s)), or Upload next to a picture in a section\'s settings. A single picture uploaded in a section goes straight into that section.',
      ],
    },
    {
      body: [],
      title: 'Put a picture in a section, and write the alt text',
      how: [
        'Open the page in the editor and click the section.',
        'Next to the picture in its settings, click Choose and pick one from the library. Or click Upload for a new one, or Clear to remove it.',
        'Open the Section SEO card under the picture to see Image SEO & metadata. In Alt text (marked Required for SEO) describe what is in the picture, plainly. Tick Decorative image instead only if it adds nothing.',
        'Loading: Lazy loads a picture as the visitor scrolls to it and suits most pictures. Eager loads it straight away, which suits a picture at the very top of the page.',
        'Click Save & use in section to keep your changes.',
      ],
      points: [
        'Alt text helps screen-reader users and Google. Write what you see, not a sales line.',
        'Photos must be real, used with permission, and show no names, house numbers or number plates.',
      ],
    },
    {
      body: [],
      title: 'Tidy the library, safely',
      points: [
        'To group pictures, click them to select, type a Category label (for example Practice) and click Set category. Filter by category with the drop-down.',
        'To remove several, select them and click Delete selected. The x on a single picture removes just that one.',
        'Deleting a picture from the library also removes it from every section that uses it, and cannot be undone. Only delete pictures you are sure are not used.',
        'Large pictures add up: if Publish says Publish payload too large, upload fewer or smaller ones.',
      ],
    },
    {
      title: 'Brand logos',
      where: 'CMS > Manage CMS > Site & admin > Brand logos',
      body: ['Brand logos is the library of manufacturer logos shown in the Brand banner section.'],
      how: [
        'Click + Add logo to upload one. It goes into the banner straight away.',
        'Type in the box under a logo to rename it.',
        'Tick banner on a logo to show it in the manufacturer banner on the website, or untick to hide it.',
        'The x deletes the logo at once, with no question asked, so be sure before you click it.',
      ],
    },
    {
      title: 'The mega menu and the top bar',
      where: 'CMS > Manage CMS > Site & admin > Mega menu',
      body: [
        'The Mega menu screen controls the navigation along the top of the website and the thin dark strip above the logo. It shows the top bar settings, a live preview of the menu, and the settings for the menu item you have picked. Changes save as you go, but only appear on the website after a publish.',
      ],
      how: [
        'Top bar: under Top bar (thin strip above the logo) you can untick Show to hide it, and change Accreditations (left text), Opening hours, Phone (shown) and Phone link (tel:). Typing the phone number fills in the link. Keep the phone as 01633 965205. Rating value is still a box there, but the website no longer shows a rating, so changing it has no effect.',
        'Menu items: click an item in the preview bar to pick it. Drag items along the bar to reorder them, and change its Label.',
        'For a plain link, untick Enable mega menu (columns, links & featured panel) and set This item links directly to. For a drop-down, tick it and edit the columns, links and featured panel.',
        'Quick adds at the bottom: + Estimator, + Blog, + Funding, + FAQs and + Contact add common links in one click. + Add top-level item and + Add column add structure.',
      ],
      points: [
        'The x on a link, remove column, and Remove top-level item then Remove item delete straight away.',
        'If you still see an old link after publishing, hard-refresh the home page.',
      ],
      example: 'You upload a photo of a finished battery installation into the Image library and type the category Battery. Back in the editor you open the Image + text section on the Battery backup page, click Choose and pick the photo. In the Section SEO card you write the Alt text: Wall-mounted home battery installed in a utility room, and leave Loading on Lazy. You check the photo shows no house number or number plate, then click Save & use in section. Nothing is live until the next publish.',
    },
  ],

  routine: [
    {
      title: 'Small and regular beats big and rushed',
      body: [
        'The website improves through steady, checked changes, not occasional big pushes. A good routine takes about half an hour a week and keeps pages fresh, found and accurate without anyone rushing. It also means you never publish in a hurry, which is when mistakes happen.',
      ],
    },
    {
      body: [],
      title: 'The weekly routine, step by step',
      where: 'CMS > SEO and AI report',
      how: [
        'Monday: open the SEO dashboard (CMS > SEO and AI report). Read Do this next and Waiting for you. Edit and approve any good title or description. Remember approved changes go live straight away.',
        'Every week, about 30 minutes: review and publish three new or updated pages using the lesson 6 checklist, then confirm with Page checks that they have no errors. Schedule one blog article, if there is a checked one ready.',
        'Before each publish: look at Draft pages, the Blog page and Page checks. Tell the office you are publishing.',
        'Every month: look at Website analytics and the SEO dashboard together. Which pages are getting found? Do more of what works.',
      ],
      points: [
        'Three pages a week is plenty. Quality and accuracy matter more than speed.',
        'Keep a short note of what you changed each week. It helps when someone asks why a page looks different.',
      ],
    },
    {
      title: 'Where to get help',
      where: 'Help > Website',
      body: [
        'The full help pages are under Help > Website, and you can search them for any word. Searching for publish, for instance, finds the preview and publish page. The CMS guide is under CMS > CMS guide, and you can print the handout from there.',
        'The Report button at the bottom right of the CMS sends a bug report or feature request. Use it when something looks broken or when you wish the tool did something it does not.',
        'If a menu item or tool is missing, ask an admin to tick Website CMS (and Analytics for the analytics pages) under Portal access on the Users page. Do not borrow a colleague\'s login.',
      ],
    },
    {
      body: [],
      title: 'Know who does what',
      points: [
        'Write down who the admins are, and who publishes the website.',
        'Only admins can use the AI page builder and Bulk create, write new blog articles, schedule or delete articles, change the Facts sheet and publish anyway past a page check.',
        'Everyone with Website CMS can edit pages, add and delete pages, change the menu and pictures, and publish the whole site. That is why the office agrees who publishes and when.',
      ],
    },
    {
      title: 'When in doubt, and a worked week',
      body: [
        'If you are unsure, do not guess. Check the Help pages, ask an admin, or leave the change until you know. Nothing on the website is urgent enough to publish something untrue.',
      ],
      example: 'On Monday you open the SEO dashboard and see a suggested description for the Battery backup page under Waiting for you. It reads well and has no claims you cannot back, so you approve it. On Wednesday you spend 30 minutes on three pages: you work through the checklist on each, fix two broken links the Page checks listed, and ask a colleague to read them. On Thursday you check Draft pages and the Blog page, tell the office, and publish. On Friday you open the live pages in a private window and on your phone, and note the week\'s changes in a short list.',
    },
  ],
};
