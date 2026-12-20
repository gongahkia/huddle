import {expect,test,type FrameLocator,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
// ADR 0003 part C in the UI playground: record a 3-page flow, walk it, comment with a journey, triage on the board.
const origin='http://localhost:4326';
async function open(page:Page) {await page.setViewportSize({width:1440,height:1000});await page.goto(origin+'/playground/?reviewer=alex&scenario=isolated&capabilities=full');await expect(page.locator('#connection')).toContainText('ready',{timeout:20000});const app=page.frameLocator('#preview');await app.getByRole('button',{name:'Expand feedback',exact:true}).click();await expect(app.locator('.content')).toHaveAttribute('aria-busy','false',{timeout:20000});return app;}
const panel=(app:FrameLocator)=>app.getByRole('complementary',{name:'Huddle feedback',exact:true});
async function settled(app:FrameLocator) {await expect(app.locator('.content')).toHaveAttribute('aria-busy','false',{timeout:20000});}
async function expanded(app:FrameLocator) {const expand=app.getByRole('button',{name:'Expand feedback',exact:true});await expect(async()=>{if(await expand.isVisible())await expand.click({timeout:1000});await expect(app.locator('.panel')).toBeVisible({timeout:1000});}).toPass({timeout:20000});await settled(app);} // a pending step walkthrough expands the panel by itself
test('records, reorders and walks a three-page flow, posts a step comment with a trimmed journey and triages it on the board',async ({page,browserName})=>{
 test.setTimeout(90000);const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const app=await open(page),review=panel(app),name=`Signup ${browserName} ${Date.now()}`;
 await review.getByRole('button',{name:'Flows',exact:true}).click();await review.getByLabel('New flow name',{exact:true}).fill(name);await review.getByRole('button',{name:'Start flow from this page',exact:true}).click();
 await expect(review.getByText(`Recording flow “${name}”`,{exact:true})).toBeVisible();await expect(review.locator('.flow-steps li')).toHaveCount(1);
 await app.getByRole('link',{name:'Settings',exact:true}).click();await settled(app);await review.getByRole('button',{name:'Add this page',exact:true}).click();await expect(review.getByText(`Added step 2 to “${name}”.`)).toBeVisible();
 await app.getByRole('link',{name:'Billing',exact:true}).click();await expect(app.locator('h1:visible')).toContainText('Plan and invoices');await expanded(app); // full document navigation keeps the recording
 await expect(review.getByText(`Recording flow “${name}”`,{exact:true})).toBeVisible();await review.getByRole('button',{name:'Add pinned step',exact:true}).click();await app.getByRole('heading',{name:'Team plan'}).click();await expect(review.getByText(`Added step 3 to “${name}”.`)).toBeVisible();
 await review.getByRole('button',{name:'Flows',exact:true}).click();await review.getByRole('button',{name:new RegExp(name)}).click();const steps=review.getByRole('list',{name:'Flow steps'}).locator('li');
 await expect(steps).toHaveCount(3);await expect(steps.nth(0)).toContainText('1. Make room for a calmer launch.');await expect(steps.nth(1)).toContainText('2. Workspace defaults');await expect(steps.nth(2)).toContainText('3. Team plan');await expect(steps.nth(2)).toHaveAttribute('aria-current','step');
 const audit=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();expect(audit.violations).toEqual([]);if(browserName==='chromium')await page.screenshot({path:'output/playground/flow-detail.png'});
 await review.getByRole('button',{name:'Move step 3 up',exact:true}).click();await expect(steps.nth(1)).toContainText('2. Team plan');await review.getByRole('button',{name:'Move step 2 down',exact:true}).click();await expect(steps.nth(2)).toContainText('3. Team plan');
 // walkthrough: step 1 opens its page in a new document and reopens the flow there
 await review.getByRole('button',{name:/^Open step 1:/}).click();await expect(app.locator('h1:visible')).toContainText('Make room for a calmer launch');await expanded(app);
 await expect(review.getByRole('list',{name:'Flow steps'}).locator('li').first()).toHaveAttribute('aria-current','step');
 await review.getByRole('button',{name:'Next step →',exact:true}).click();await expect(app.locator('h1:visible')).toContainText('Workspace defaults');await expanded(app);await expect(review.getByRole('list',{name:'Flow steps'}).locator('li').nth(1)).toHaveAttribute('aria-current','step');
 // journey (in-memory, this document): typed values and query strings never enter the trail
 await app.locator('#workspace-name').fill('typed-secret-value');await app.getByRole('link',{name:'Overview',exact:true}).click();await settled(app);await app.getByRole('link',{name:'Settings',exact:true}).click();await settled(app);
 await review.getByRole('button',{name:'Comment on this step',exact:true}).click();const composer=app.locator('form:has(#huddle-body)'),journey=composer.locator('details.journey-steps');await expect(composer.getByLabel('Attach journey',{exact:true})).toBeChecked();await journey.locator('summary').click(); // the step composer: a floating card for element steps, the panel for page steps
 const trail=await journey.locator('li').allTextContents();expect(trail.join(' ')).not.toContain('typed-secret-value');expect(trail.join(' ')).not.toContain('?');expect(trail.some(item=>item.includes('Viewed /playground/app/settings'))).toBe(true);expect(trail.some(item=>item.includes('Clicked “Overview”'))).toBe(true);
 const before=await journey.locator('li').count();await composer.getByRole('button',{name:'Remove journey step 1',exact:true}).click();await expect(journey.locator('li')).toHaveCount(before-1);
 await expect(composer.getByText(new RegExp(`Flow: ${name} · step 2`))).toBeVisible();await composer.getByLabel('Your comment',{exact:true}).fill('The save button should say what it saves.');await composer.getByRole('button',{name:'Post comment',exact:true}).click();await expect(review.getByText('Comment saved.',{exact:true})).toBeVisible();
 await expect(review.getByText(`Journey (${before-1} steps)`,{exact:true})).toBeVisible();
 // triage board: filter by the flow and move the step comment to In progress with the keyboard-operable select
 await review.getByRole('button',{name:'Back to comments',exact:true}).click();await review.getByRole('button',{name:'Board',exact:true}).click();await settled(app);
 await review.getByLabel('Flow',{exact:true}).selectOption({label:name});await settled(app);const openColumn=review.getByRole('region',{name:/^Open/});await expect(openColumn.locator('.board-card')).toHaveCount(2); // flow discussion and the step comment
 const card=openColumn.locator('.board-card').filter({hasText:'/playground/app/settings'}).filter({hasNotText:'Flow:'});const status=card.getByRole('combobox');await status.focus();await status.selectOption('in_progress');
 await expect(review.getByRole('region',{name:/^In progress/}).locator('.board-card')).toHaveCount(1);await expect(review.getByRole('heading',{name:'Open (1)',exact:true})).toBeVisible();
 await review.getByLabel('Viewport width',{exact:true}).selectOption('narrow');await expect(review.locator('.board-card')).toHaveCount(0);await review.getByLabel('Viewport width',{exact:true}).selectOption('');
 const board=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();expect(board.violations).toEqual([]);if(browserName==='chromium')await page.screenshot({path:'output/playground/triage-board.png'});
 await review.getByRole('button',{name:'Flows',exact:true}).click();await review.getByRole('button',{name:'Stop recording',exact:true}).click();await expect(review.locator('.recording')).toHaveCount(0);expect(errors).toEqual([]);
});
test('basic capabilities hide flows, the board and journeys',async ({page})=>{
 await page.setViewportSize({width:1440,height:1000});await page.goto(origin+'/playground/?reviewer=alex&scenario=isolated&capabilities=basic');await expect(page.locator('#connection')).toContainText('ready',{timeout:20000});const app=page.frameLocator('#preview');await app.getByRole('button',{name:'Expand feedback',exact:true}).click();await settled(app);
 const review=panel(app);await expect(review.getByRole('button',{name:'Flows',exact:true})).toHaveCount(0);await expect(review.getByRole('button',{name:'Board',exact:true})).toHaveCount(0);
 await review.getByRole('button',{name:'Add page-wide comment',exact:true}).click();await expect(review.locator('.journey')).toHaveCount(0);
});
