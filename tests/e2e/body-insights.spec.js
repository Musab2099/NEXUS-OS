import { test, expect, openPage } from '../helpers/deterministic.js';
test.use({ det: { storage: {
  'nexus_workout_2026-03-15': { data: { source:'live', sessionId:'test', finished:true, log:[{exName:'Push-ups',exId:'p',set:1,reps:8,muscles:['Chest','Triceps']}] } },
  'wellness:recovery': [{date:'2026-03-15',soreness:{chest:0,arms:3,back:2,shoulders:1,legs:0,core:0}}]
} }, reducedMotion:'reduce' });
test('body view switches between logged activity and reported soreness', async ({ deterministic }) => {
  const {page}=deterministic;
  await openPage({page},'/gym.html');
  const view=page.locator('#bodyInsights');
  await expect(view.getByRole('heading',{name:'Body & training'})).toBeVisible();
  await expect(view.locator('.bi-detail').first()).toContainText('1 set');
  await view.getByLabel('Muscle map workout').selectOption({label:'2026-03-15 · Live workout'});
  await expect(view.locator('.bi-detail').first()).toContainText('1 set');
  await view.getByRole('button',{name:'Soreness',exact:true}).press('Enter');
  await expect(view.locator('.bi-fresh')).not.toHaveCount(0);
  await view.getByRole('button',{name:'Back',exact:true}).press('Enter');
  await expect(view.locator('.bi-detail').first()).toContainText('Soreness 2/5');
  await view.getByRole('button',{name:'7d',exact:true}).press('Enter');
  await expect(view.locator('.bi-column')).toHaveCount(1);
  await expect(view.getByText('Live workout')).toBeVisible();
});
test('desktop navigation is above the content',async ({deterministic})=>{
  const {page}=deterministic;
  test.skip((page.viewportSize()?.width || 0)<1024,'Desktop navigation');
  await openPage({page},'/gym.html');
  const box=await page.locator('.navbar').boundingBox();
  expect(box.y).toBeLessThanOrEqual(1);
  expect(box.width).toBeGreaterThan(1000);
  await page.locator('.navbar').getByRole('link',{name:'Goals',exact:true}).click();
  await expect(page).toHaveURL(/index.html#goals-section/);
});
