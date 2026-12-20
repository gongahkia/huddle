import {randomUUID} from 'node:crypto';
import {expect,test,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
// ADR 0003 part A in the real widget: rich text, reactions, edit/delete, search and the host notification hook
const origin='http://localhost:4326';
async function open(page:Page,query='') {const params=new URLSearchParams(query);if(!params.has('reviewer'))params.set('reviewer','alex');await page.goto(origin+'/playground/?'+params);await expect(page.locator('#connection')).toContainText('ready',{timeout:20000});const app=page.frameLocator('#preview');await app.getByRole('button',{name:'Expand feedback',exact:true}).click();await expect(app.locator('.content')).toHaveAttribute('aria-busy','false',{timeout:20000});return app;}

test('seeded markdown-lite, reactions and edited markers render safely, and others cannot edit',async ({page})=>{
 const app=await open(page),review=app.getByRole('complementary',{name:'Huddle feedback',exact:true});
 await review.locator('button.thread').filter({hasText:'Scrollable activity'}).click();
 const first=review.locator('article.comment').first();await expect(first.locator('.rich strong')).toHaveText('Spacing');await expect(first.locator('.rich li')).toHaveCount(2);await expect(first.locator('.rich code')).toHaveText('gap: 12px');
 const link=first.getByRole('link',{name:'WCAG target size note',exact:true});await expect(link).toHaveAttribute('href',/^https:\/\/www\.w3\.org\//);await expect(link).toHaveAttribute('rel','noopener noreferrer nofollow');
 await expect(first.getByRole('button',{name:/^Thumbs up: \d+$/})).toHaveAttribute('aria-pressed','false');
 const edited=review.locator('article.comment').filter({hasText:'Try 12px'});await expect(edited.locator('.edited')).toHaveText('edited');await expect(edited.getByRole('button',{name:'Edit comment',exact:true})).toHaveCount(0);
 await expect(review.locator('article.comment.deleted')).toHaveCount(1);await expect(review.locator('article.comment.deleted')).toContainText('Comment deleted');
});

test('reviewers format, react, edit, search and delete their own comments by keyboard and pointer',async ({page,browserName})=>{
 test.setTimeout(90000);const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
 const app=await open(page),review=app.getByRole('complementary',{name:'Huddle feedback',exact:true}),token=`v3-${browserName}-${randomUUID().slice(0,8)}`;
 await review.getByRole('button',{name:'Add page-wide comment',exact:true}).click();const composer=review.getByLabel('Your comment',{exact:true});
 await composer.fill(`**Note** ${token} [bad](javascript:alert(1))`);const mirror=review.locator('.editor .mirror').first();await expect(mirror.locator('.b')).toHaveText('Note');await expect(mirror.locator('.md').first()).toHaveText('**');await expect(mirror.locator('a')).toHaveCount(0);await expect(composer).toHaveAttribute('aria-describedby',/\bhuddle-body-hint\b/); // formatting is styled live under the textarea
 await composer.fill(`**Note** ${token} with *style*`);await expect(mirror.locator('.i')).toHaveText('style');
 await review.getByRole('button',{name:'Post comment',exact:true}).click();const mine=review.locator('article.comment').filter({hasText:token});await expect(mine.locator('.rich strong')).toHaveText('Note');
 await mine.getByRole('button',{name:'Add reaction',exact:true}).click();const picker=mine.getByRole('group',{name:'Choose a reaction',exact:true});await expect(picker).toBeVisible();await expect(picker.getByRole('button',{name:'Thumbs up',exact:true})).toBeFocused();
 const audit=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21aa','wcag22aa']).analyze();expect(audit.violations).toEqual([]);
 await page.keyboard.press('Escape');await expect(picker).toHaveCount(0);await expect(mine.getByRole('button',{name:'Add reaction',exact:true})).toBeFocused();await expect(review).toBeVisible();
 await mine.getByRole('button',{name:'Add reaction',exact:true}).press('Enter');await picker.getByRole('button',{name:'Rocket',exact:true}).focus();await page.keyboard.press('Enter');
 const rocket=mine.getByRole('button',{name:'Rocket: 1, including you',exact:true});await expect(rocket).toHaveAttribute('aria-pressed','true');await rocket.click();await expect(mine.getByRole('button',{name:/^Rocket:/})).toHaveCount(0);
 await mine.getByRole('button',{name:'Edit comment',exact:true}).click();const field=review.getByLabel('Edit comment',{exact:true});await expect(field).toBeFocused();await field.fill(`Edited **${token}**`);const editMirror=field.locator('xpath=preceding-sibling::div[contains(@class,"mirror")]');await expect(editMirror.locator('.b')).toHaveText(token);await field.fill(`Edited ${token}`);await expect(editMirror).toContainText(`Edited ${token}`);await review.getByRole('button',{name:'Save edit',exact:true}).click();
 const changed=review.locator('article.comment').filter({hasText:`Edited ${token}`});await expect(changed.locator('.edited')).toHaveText('edited');await expect(changed.getByRole('button',{name:'Edit comment',exact:true})).toBeFocused();
 await review.getByRole('button',{name:'Back to comments',exact:true}).click();await review.getByRole('button',{name:'Add page-wide comment',exact:true}).focus();await page.keyboard.press('Control+f');await expect(review.getByRole('searchbox',{name:'Search comments',exact:true})).toBeFocused();await review.getByRole('searchbox',{name:'Search comments',exact:true}).fill(`EDITED ${token.toUpperCase()}`);await review.getByRole('button',{name:'Search',exact:true}).click();
 const hit=review.locator('button.search-hit');await expect(hit).toHaveCount(1);await expect(hit).toContainText(`Edited ${token}`);await hit.click();
 await changed.getByRole('button',{name:'Delete comment',exact:true}).click();const confirm=review.getByRole('alertdialog',{name:'Delete comment',exact:true});await expect(confirm.getByRole('button',{name:'Delete',exact:true})).toBeFocused();
 await page.keyboard.press('Escape');await expect(confirm).toHaveCount(0);await expect(changed.getByRole('button',{name:'Delete comment',exact:true})).toBeFocused();
 await changed.getByRole('button',{name:'Delete comment',exact:true}).click();await confirm.getByRole('button',{name:'Delete',exact:true}).click();
 await expect(review.getByText('Comment deleted.',{exact:true})).toBeVisible();await expect(review.locator('article.comment.deleted')).toHaveCount(1);await expect(review.locator('article.comment').filter({hasText:token})).toHaveCount(0);
 await review.getByText('Thread history',{exact:true}).click();await expect(review.locator('.history-entry summary').filter({hasText:'Deleted a comment'})).toHaveCount(1);
 await review.getByRole('button',{name:'Back to thread',exact:true}).click();await review.getByRole('button',{name:'Back to comments',exact:true}).click();await review.getByRole('button',{name:'Search',exact:true}).click();await expect(review.getByText('No matching comments.',{exact:true})).toBeVisible();await review.getByRole('button',{name:'Clear search',exact:true}).click();await expect(review.getByRole('searchbox',{name:'Search comments',exact:true})).toBeFocused();
 await page.locator('#notifications summary').click();await expect(page.locator('#activity-events')).toContainText('Alex Rivera deleted',{timeout:5000});await expect(page.locator('#activity-events')).toContainText('Alex Rivera edited');
 expect(errors).toEqual([]);
});

test('basic hosts show none of the v3 comment controls',async ({page})=>{
 const app=await open(page,'?capabilities=basic'),review=app.getByRole('complementary',{name:'Huddle feedback',exact:true});
 await expect(review.getByRole('searchbox',{name:'Search comments',exact:true})).toHaveCount(0);await review.locator('button.thread').filter({hasText:'Scrollable activity'}).click();
 await expect(review.locator('article.comment').first()).toBeVisible();await expect(review.getByRole('button',{name:'Add reaction',exact:true})).toHaveCount(0);await expect(review.getByRole('button',{name:'Edit comment',exact:true})).toHaveCount(0);await expect(review.getByLabel('Preview formatting',{exact:true})).toHaveCount(0);
 await expect(review.locator('article.comment').first().locator('.rich strong')).toHaveText('Spacing'); // stored rich text still renders safely
});
