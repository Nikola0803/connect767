# Connect767 mobile compatibility audit

December 4, 2026

## Release status

The audit work is on `codex/mobile-compatibility-audit-20261204`. The rollback point is `1ad8109e688c863dfae0e2111f5ff8fca047fbb2`. The baseline was also checked out separately so comparisons used the same source that was live at the start of the audit. The changes include a frontend preview and Connect767 CMS 2.13.7 for the WordPress admin tables. Vercel built the preview successfully and requires sign-in to open it. Production promotion remains pending the staging acceptance checks below. [Draft pull request](https://github.com/Nikola0803/connect767/pull/2) · [Vercel staging preview](https://connect767-git-codex-mobile-compatibility-aud-70f948-connect767.vercel.app)

## Test coverage

The Playwright inventory discovers all 29 frontend route patterns from `src/App.jsx`, including the wildcard. The selected routes cover the home and global navigation, directory search and filters, listing profiles and storefronts, listing registration and editing, matching, saved listings, community, articles, shop and product details, cart and checkout, order confirmation, account entry and recovery, dashboard and messages, both design studios, custom product editor, and help and legal pages.

The screen-width sweep uses 320, 360, 375, 390, 393, 412, 414, 430, 480, 540, 600, 690, 768, 820, 915, 1024, 1280 and 1440 CSS px. It includes transitions from a phone to a wider layout, a 390 px-high landscape layout and back to portrait. Additional checks use 200% text sizing on the home page, 125% text sizing on checkout and DPR 3 for the WebGL canvas. Simulated viewports exercise dimensions and input behavior. They do not reproduce a physical phone's operating system, GPU memory or on-screen keyboard.

Where a live integration could create an account, booking, order, AI charge, email or other persistent record, tests used local fixtures or intercepted requests. The admin layout was rendered with synthetic WordPress data. No paid service was introduced and no real transaction was made.

### Automated verification

- GitHub Actions passed 234 browser cases, with 26 planned skips. This run included Chromium, WebKit and Firefox 159 on Linux. [Hosted mobile test run](https://github.com/Nikola0803/connect767/actions/runs/47433992967)
- Windows Playwright run across Android-profile and desktop Chromium plus iPhone and iPad WebKit profiles. 188 tests passed on the first attempt, two iPad navigation checks passed on retry and 18 planned duplicate cases were skipped. There were no final test failures.
- Vitest passed 806 tests in 111 files. The desktop browser checks covered the standard directory, account, shopping, booking and designer flows.
- PHP 8.3.13 syntax checks passed for the plugin entry point and three changed admin modules.
- The strict production build passed, including breadcrumb schema, 77 generated product pages and the initial JavaScript budget. The on-demand 3D chunk still generates a size advisory.

### Device compatibility matrix

Passing entries refer to the features and conditions exercised. Mobile runs were emulations on a Windows workstation.

| Browser or device profile | Evidence | Status |
| --- | --- | --- |
| Chrome 158 on Windows desktop, 1440 px | Route, hover, checkout, booking, keyboard and customizer checks | Pass |
| Android Chrome emulation, Pixel 7 and 320–1440 px sweep | Chromium layout, touch, resize, appointment clock, checkout and all sports | Pass |
| WebKit 27.2, iPhone profiles including SE and 13 Mini | 320–1440 px reflow sweep, fixture checkout, booking, composer and 2D fallback | Pass for tested emulation |
| WebKit 27.2, iPad Mini and iPad profiles | Tablet layout, touch account menu, fixture checkout and garment previews | Pass for tested emulation |
| Narrow and wide foldable layouts | 320–820 px transitions and portrait/landscape emulation | Partial Support. Fold hinges and multi-window OS behavior remain untested. |
| WebGL unavailable or lost | Baseline editor failure reproduced. Candidate returned to the 2D editor. | Fail at baseline. Pass on candidate in Chromium. |
| Firefox 159 on Linux | Hosted Playwright responsive run at 390 px, including all route entries and fixture interactions | Pass |
| Microsoft Edge and Windows Firefox | Local automation could not start the engines reliably. Native Firefox UI automation was unavailable. | Not Tested on Windows |
| Physical iPhone, iPad, Samsung, Pixel, Motorola, Xiaomi, Redmi, OnePlus and Oppo | No physical-device or authorized remote-device lab was available. | Not Tested |
| Samsung Internet, Facebook and Instagram in-app browsers, older mobile WebViews | Emulation covers relevant widths. Host-app permissions, keyboards, payment redirects and file access require those apps. | Not Tested |
| Devices below the project's Tailwind browser floor | Current framework does not support these engines for all site styles. | Partial Support at best. See the compatibility limits. |

## Findings and corrections

| Severity | Surface | Root cause | Correction and observed result |
| --- | --- | --- | --- |
| Critical | Uniform Studio keyboard | A fixed-height nested pane clipped important composer controls whenever the keyboard occluded most of the viewport. | Uses the visual viewport, distinguishes keyboard occlusion from pinch zoom, reduces compact chrome and gives the composer room to scroll. At 320 px with a synthetic 250 px visual viewport, the Send button became reachable and part of the garment remained visible. |
| High | Product customizer | The mobile flex panels collapsed over the preview button. Unavailable WebGL also failed inside the renderer and replaced the editor. | Reflows the preview, controls and garment views, and retains the 2D editor and layers when WebGL is unavailable or the context is lost. Branded Chrome rendered an actual WebGL canvas at 1.25× for a phone profile with DPR 3 and recovered to 2D when the context was deliberately lost. |
| High | Initial JavaScript | Vite's manual groups pulled shared dependencies into the Three.js and Stripe chunks, so both chunks were requested by the initial HTML. | Uses automatic code splitting and adds a 160 KiB gzip ceiling for module scripts and module preloads in the initial HTML. The 3D and payment paths remain reachable on demand. |
| High | Navigation and directory filters | CSS closed mobile controls at breakpoints while JavaScript left body scrolling locked. The tablet account menu required hover. | State and scroll locking now follow breakpoint transitions. The account menu responds to tap, keyboard and mouse. The directory dialog moves focus inside and returns it on Escape. Both Chromium and WebKit released the scroll lock on resize in the browser comparison. |
| High | Community sheets | Deferred post-card rendering established a containing block for fixed menus and dialogs, anchoring them to individual posts and clipping them as the page scrolled. | Open overlays use viewport positioning without paint containment. A 180 px scroll moved the original menu by 180 px, while the corrected menu remained at the same viewport position. Date, identity and verified-listing labels also received accessibility corrections. |
| High | Cart and ready-made roster | Fixed layout squeezed the roster selectors and sock quantity field. The cart footer could move outside the short landscape viewport and leave keyboard focus behind the drawer. | At 320 px, size and sleeve selectors grew from 30 px to 102 px and the sock quantity field from 47 px to 80 px. The cart has a labelled modal, a scrollable body and 44 × 44 CSS px mobile stepper controls. Escape and focus restoration were verified on the local fixture. |
| High | Checkout | A no-wrap pickup button and decoration took up space needed by the label. Address summaries and inputs also needed narrow-screen reflow and keyboard metadata. | At 320 px and 125% text sizing, the pickup button label fit and wrapped. Shipping fields now carry explicit autocomplete data and contact fields use the appropriate keyboard. |
| Medium | Home and text zoom | Hero and card text flowed beyond their columns at enlarged text size. Some touch controls were too small, and one share trigger lacked an accessible name. | The 320 px home page now keeps its main content at 320 px under simulated 200% text size, compared with a 354 px scroll width in the Chromium baseline. Carousel controls gained larger touch targets and state, and the share trigger has a visible-matching name. |
| Medium | Listing and account forms | Some fields missed autofill metadata and validation text was not connected to its input. Generic ARIA names on decorative asterisks produced violations. | Keeps visible required markers and exposes the fields' native required state. Field-level errors identify their controls. Focused required-field recovery respects reduced-motion settings. Photo positioning preserves normal touch scrolling outside drag mode and works with arrow keys. |
| Medium | Reviews and messaging | Review overlays lacked predictable focus handling. Long messages and compact composers could clip, and Enter during input-method composition could send too soon. | Review modal focus and short-viewport behavior were corrected. Messaging wraps long content, preserves drafts and leaves an in-progress composition intact. |
| Medium | WordPress admin | Wide admin payout, submission and verification tables forced or squeezed the page on phone widths. | The tables use named, keyboard-scrollable regions. Synthetic booking payouts kept the page at 320 px with a 680 px table in a 288 px scroll region, and rendered at full width on desktop. |
| Medium | Footer newsletter | The old client-only form sent an email address into the URL through the browser's default GET submission. No subscription endpoint was found. | Uses an explicit newsletter enquiry link to the existing Connect767 address. A subscription provider is needed to restore automatic enrollment. |

## Studio and commerce verification

The Studio route was exercised for soccer, basketball, netball, cricket, goalkeeper and other garments. Verified cases include visible garment foundations, the composer and preview tabs, draft retention through a layout change, synthetic artwork upload, zoom and fit controls, a fixture-generated protected bitmap and restoration after reload. The separate customizer retained its 2D edit and upload controls when 3D failed. Original printable artwork was preserved.

Commerce tests used real frontend components with synthetic product, roster, account and checkout data. They cover variant selection, cart validation and quantity changes, minimums, roster inputs, coupon UI, address verification and the local pickup path. Existing automated suites exercise server contracts, quote behavior and totals. Provider-hosted authentication, SCA/3DS redirects, live address verification and actual settlement require a configured sandbox staging environment.

## Performance

The initial production HTML declared approximately 394.5 KiB gzip JavaScript at baseline and 124.7 KiB after the code-splitting correction, a reduction of about 68%. These are bytes for HTML-declared module scripts and preloads from repeated local builds. The production build keeps a separate on-demand 3D chunk. The generated SEO schema and total asset budgets also passed.

Three cold-context Chrome trials per build used the Pixel 7 profile, 4× simulated CPU slowdown, 150 ms latency, roughly 1.6 Mbit/s downlink and local production builds. The readiness point was the visible garment or the operable editor. One baseline run took much longer than the others, so the table reports medians. Browser resource timing reports transfer bytes separately from the HTML budget.

| Surface | Median time to readiness before | Median time after | Median JavaScript transfer before → after |
| --- | ---: | ---: | ---: |
| Soccer Studio | 4,481 ms | 3,030 ms | 484,677 → 208,703 bytes |
| Manual customizer | 4,214 ms | 2,387 ms | 418,743 → 143,353 bytes |

The candidate loaded neither route's 3D bundle during these opening checks. Lighthouse could not attach to the installed Chrome debugging port in this environment. The local results provide no measurement of real visitor p75 LCP, INP or CLS, or of Caribbean and diaspora connection latency. [Field and lab measurement guidance](https://web.dev/articles/vitals-measurement-getting-started)

## Accessibility and compatibility limits

The audit targets WCAG 2.2 AA. Axe reported problems with control names, required markers, label matching, contrast and target size. After the fixes, the selected automated rules had no violations in the exercised home, directory, registration, community, sign-in and Soccer Studio fixture states. The palette changes retain the existing brand colors with slightly deeper green and orange where needed for text contrast. Automated checks do not verify all WCAG criteria. VoiceOver, TalkBack, physical notches and system keyboards, and full WCAG conformance require manual checks. [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

The current Tailwind 4 baseline targets Safari 16.4+, Chromium 111+ and Firefox 128+. Devices confined to older engines have no supported baseline for all layouts. A separate CSS platform migration would be needed to lower that floor. [Tailwind CSS browser compatibility](https://tailwindcss.com/docs/compatibility)

## Repeatable checks

Run `npm ci`, `npx playwright install chromium firefox webkit`, then `npm run test:mobile`. The suite starts two isolated loopback builds. One uses the application's public fixtures. The other uses intercepted WordPress responses for booking and checkout. The suite blocks live third-party requests and accounts for all router patterns. Failure screenshots and traces are retained automatically. Set `C767_EVIDENCE_DIR` to save selected successful screenshots. [Playwright browser and emulation documentation](https://playwright.dev/docs/browsers)

The GitHub **Mobile compatibility** workflow runs on pull requests and pushes to `main` or `master`. To enforce verification before releases, make its `responsive-browser-tests` job a required status check on both branches and promote only verified builds. GitHub settings and production deployment configuration were outside the staging changes.

## Files and evidence

Changes cover frontend layouts, forms, Studio and customizer components, commerce pages, four admin table surfaces, Vite chunking, build-budget validation and browser tests. New permanent files include the GitHub Actions mobile workflow, Playwright configuration, the local browser test server, browser specs and fixtures, a review modal test, and this report. No tracked files were removed.

The companion evidence archive includes nine before-and-after screenshot pairs, test output, synthetic admin and Studio verification, axe results, the lab samples and `changed-files.txt`. Open `screenshots.html` in the extracted archive to compare images.

## Acceptance still pending

- Physical phones and tablets, devices with a real on-screen keyboard, VoiceOver and TalkBack, relevant older engines, Samsung Internet and native in-app WebViews.
- Authenticated staging WordPress verification with real permissions and provider sandbox tests for Stripe, PayPal, shipping, tax and protected downloads.
- Real-user performance measurements from Dominica and the diaspora, account device analytics and verified social link destinations. The newsletter currently accepts enquiries through an email draft. Subscription enrollment needs a provider.

## Deployment and rollback

1. Open the audit branch's frontend preview. Install the CMS 2.13.7 package only on staging, after taking the normal staging backup.
2. Run the Playwright workflow and test on physical iPhone and Android devices. Verify the intended older browser versions, screen readers, in-app WebViews, slow connections, and low-memory GPU fallback.
3. Use staging accounts and provider sandbox credentials to check payment authentication, shipping verification, taxes, admin roles and protected downloads. Keep staging test transactions out of production.
4. Promote the frontend and plugin once the staging and physical-device checks pass. Verify the public URL, plugin version and checkout behavior after promotion.
5. To roll back, restore the frontend to commit `1ad8109` and reinstall Connect767 CMS 2.13.6. There is no schema change in this release.
