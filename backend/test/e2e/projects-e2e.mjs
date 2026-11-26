// 5S implementation projects: the seven-phase plan, automatic step status (Sort / Set in order from red tags, layout
// maps, plans and photos), steps confirmed by hand, area teams and storyboard slides, PDF / PowerPoint export, access
// rules and tenant isolation. Run from backend dir.
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/');
const { PrismaClient } = require('@prisma/client');
const sharp = require('sharp');
const db = new PrismaClient();
const B = `${process.env.E2E_BASE_URL ?? 'http://localhost:3901'}/api/v1`;
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra !== '' ? '  -> ' + extra : ''}`); };
const req = async (method, path, { token, body } = {}) => {
  const r = await fetch(B + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get('content-type') ?? '';
  if (!type.includes('json')) return { status: r.status, type, bytes: Buffer.from(await r.arrayBuffer()) };
  let json = null; try { json = await r.json(); } catch {}
  return { status: r.status, data: json?.data ?? json, json, type };
};
const msg = (r) => `${r.status} ${JSON.stringify(r.json?.message ?? '')}`;
const login = async (email) => (await req('POST', '/auth/login', { body: { email, password: 'Admin@123456' } })).data.accessToken;
const COORD = await login('coordinator.5s@skilglobal.com');
const OWNER = await login('owner.cnc01@skilglobal.com');
const AUDITOR = await login('auditor.lead@skilglobal.com');
const ADMIN = await login('admin@skilglobal.com');
const APEX = await login('admin@apex-aero.com');
const users = (await req('GET', '/users', { token: ADMIN })).data;
const owner = users.find((u) => u.email === 'owner.cnc01@skilglobal.com');
const coord = users.find((u) => u.email === 'coordinator.5s@skilglobal.com');
const operator = users.find((u) => u.email === 'operator.ravi@skilglobal.com');
const node = (await req('GET', '/organization/nodes', { token: COORD })).data[0];
const mkLoc = async (name, code, ownerId) =>
  (await req('POST', '/locations', { token: COORD, body: { name, areaCode: code, orgNodeId: node.id, locationType: 'PRODUCTION_LINE', ownerId } })).data;
const photo = async (color) => `data:image/jpeg;base64,${(await sharp({ create: { width: 320, height: 200, channels: 3, background: color } }).jpeg().toBuffer()).toString('base64')}`;
const step = (area, key) => area.steps.find((s) => s.key === key);

// --- Catalogue and the seeded demo project ---
let r = await req('GET', '/projects/catalogue', { token: OWNER });
check('catalogue lists 7 phases and 22 steps', r.status === 200 && r.data.phases.length === 7 && r.data.steps.length === 22, msg(r));
check('AI images and AI-written points are off without configuration', r.data.aiImageGeneration === false && r.data.aiSlideText === false);
check('every step names how it is completed', r.data.steps.every((s) => s.how && ['PROJECT', 'AREA'].includes(s.scope)));
r = await req('GET', '/projects', { token: OWNER });
const demo = r.data.find((p) => p.name === 'Bengaluru Plant 5S rollout');
check('demo project is listed with 4 areas', r.status === 200 && !!demo && demo.areaCount === 4, msg(r));
r = await req('GET', `/projects/${demo.id}`, { token: AUDITOR });
check('any member can read a project', r.status === 200 && r.data.phases.length === 7 && r.data.areas.length === 4, msg(r));
const byCode = Object.fromEntries(r.data.areas.map((a) => [a.location.areaCode, a]));
check('CNC: Sort in progress (a tagged item is still at the machines)', byCode['LOC-BLR-MACH-CNC01'].sortStatus === 'IN_PROGRESS', byCode['LOC-BLR-MACH-CNC01'].sortStatus);
check('CNC: Set in order done (map, plan and shadow board)', byCode['LOC-BLR-MACH-CNC01'].setInOrderStatus === 'DONE');
check('Tool Crib: Sort done (tagged item moved to the red-tag area)', byCode['LOC-BLR-MACH-TOOL01'].sortStatus === 'DONE');
check('Packing: Sort confirmed by hand with a note', byCode['LOC-BLR-ASM-PACK01'].sortStatus === 'DONE' && !!step(byCode['LOC-BLR-ASM-PACK01'], '3.3').manual?.note);
check('Packing: Set in order in progress', byCode['LOC-BLR-ASM-PACK01'].setInOrderStatus === 'IN_PROGRESS');
check('initial assessment comes from the first audit after the start', step(byCode['LOC-BLR-MACH-CNC01'], '2.1').status === 'DONE' && byCode['LOC-BLR-MACH-CNC01'].baseline?.score > 0);
check('demo slides carry captions and sustainment points', byCode['LOC-BLR-MACH-CNC01'].slide.beforeCaption && byCode['LOC-BLR-MACH-CNC01'].slide.sustainmentPoints.length > 0);
check('project steps report the kaizen days', r.data.projectSteps.find((s) => s.key === '1.4').status === 'DONE');

// --- Create a project ---
const locA = await mkLoc('ISO Project Cell A', 'iso-prj-a', owner.id);
const locB = await mkLoc('ISO Project Cell B', 'iso-prj-b', coord.id);
r = await req('POST', '/projects', { token: OWNER, body: { name: 'ISO-Owner project', startDate: '2026-01-01', targetEndDate: '2026-06-30' } });
check('area owners cannot create projects', r.status === 403, msg(r));
r = await req('POST', '/projects', { token: COORD, body: { name: 'ISO-Bad dates', startDate: '2026-06-01', targetEndDate: '2026-05-01' } });
check('end before start rejected', r.status === 400, msg(r));
r = await req('POST', '/projects', { token: COORD, body: { name: 'ISO-Half kaizen', startDate: '2026-01-01', targetEndDate: '2026-06-30', kaizenStartDate: '2026-01-10' } });
check('only one kaizen day rejected', r.status === 400, msg(r));
r = await req('POST', '/projects', { token: COORD, body: { name: 'ISO-Unknown area', startDate: '2026-01-01', targetEndDate: '2026-06-30', locationIds: ['00000000-0000-4000-8000-000000000000'] } });
check('unknown area rejected', r.status === 400, msg(r));
const start = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
const end = new Date(Date.now() + 140 * 86400000).toISOString().slice(0, 10);
r = await req('POST', '/projects', { token: COORD, body: { name: 'ISO-Smoke rollout', startDate: start, targetEndDate: end, locationIds: [locA.id, locB.id] } });
check('coordinator creates a project with two areas', r.status === 201 && r.data.areas.length === 2 && /^PRJ-\d{4}-\d{3}$/.test(r.data.code), msg(r));
const P = r.data.id;
const phases = r.data.phases;
check('seven phases are planned back to back', phases.every((p, i) => p.plannedStart && (i === 0 || new Date(p.plannedStart) > new Date(phases[i - 1].plannedEnd))));
let areaA = r.data.areas.find((a) => a.location.id === locA.id);
const areaB = r.data.areas.find((a) => a.location.id === locB.id);
check('area owner becomes the first champion', areaA.champion?.id === owner.id && areaB.champion?.id === coord.id);
check('new areas start Not started', areaA.sortStatus === 'NOT_STARTED' && areaA.setInOrderStatus === 'NOT_STARTED');

// --- Access rules ---
r = await req('PATCH', `/projects/${P}`, { token: OWNER, body: { name: 'ISO-Hijack' } });
check('area owner cannot edit the plan', r.status === 403, msg(r));
r = await req('PATCH', `/projects/${P}/areas/${areaA.id}`, { token: OWNER, body: { expectedBenefits: ['ISO benefit'] } });
check("owner edits their area's slide", r.status === 200, msg(r));
r = await req('PATCH', `/projects/${P}/areas/${areaB.id}`, { token: OWNER, body: { expectedBenefits: ['ISO benefit'] } });
check("owner cannot edit another area's slide", r.status === 403, msg(r));
r = await req('PATCH', `/projects/${P}/areas/${areaA.id}`, { token: OWNER, body: { teamMemberIds: [operator.id] } });
check('owner cannot choose the team', r.status === 403, msg(r));
r = await req('PATCH', `/projects/${P}/areas/${areaA.id}`, { token: AUDITOR, body: { keyImprovements: ['x'] } });
check('auditor cannot edit an area they do not own', r.status === 403, msg(r));
r = await req('GET', `/projects/${P}`, { token: APEX });
check('another organization cannot read the project', r.status === 404, msg(r));

// --- Team (step 1.2) ---
r = await req('PATCH', `/projects/${P}/areas/${areaA.id}`, { token: COORD, body: { teamMemberIds: [operator.id] } });
areaA = r.data.areas.find((a) => a.id === areaA.id);
check('coordinator sets the team; 1.2 done', r.status === 200 && step(areaA, '1.2').status === 'DONE' && areaA.team[0]?.id === operator.id, msg(r));
r = await req('PATCH', `/projects/${P}/areas/${areaA.id}`, { token: COORD, body: { teamMemberIds: ['00000000-0000-4000-8000-000000000000'] } });
check('unknown team member rejected', r.status === 400, msg(r));

// --- Sort follows the red tags ---
const tag = await db.redTag.create({
  data: { tenantId: locA.tenantId, tagNumber: 'ISO-RT-0001', locationId: locA.id, itemName: 'ISO spare bracket', reason: 'ISO test', status: 'RED_TAGGED', taggedById: owner.id },
});
r = await req('GET', `/projects/${P}`, { token: OWNER });
areaA = r.data.areas.find((a) => a.id === areaA.id);
check('a red tag at the area: Sort in progress', areaA.sortStatus === 'IN_PROGRESS', `${areaA.sortStatus} ${step(areaA, '3.3').detail}`);
await db.redTag.update({ where: { id: tag.id }, data: { status: 'IN_HOLDING_AREA' } });
r = await req('GET', `/projects/${P}`, { token: OWNER });
areaA = r.data.areas.find((a) => a.id === areaA.id);
check('tagged item moved out: Sort done automatically', areaA.sortStatus === 'DONE', step(areaA, '3.3').detail);

// --- Set in order: map (auto), plan (by hand), apply (auto) ---
await db.locationDocument.create({ data: { tenantId: locA.tenantId, locationId: locA.id, title: 'ISO layout', docType: 'LAYOUT_MAP', fileUrl: 'https://example.invalid/iso.pdf' } });
r = await req('PUT', `/projects/${P}/steps/4.2`, { token: OWNER, body: { areaId: areaA.id, done: true, note: 'ISO plan agreed' } });
areaA = r.data.areas.find((a) => a.id === areaA.id);
check('owner confirms the set-in-order plan', r.status === 200 && step(areaA, '4.2').status === 'DONE' && step(areaA, '4.2').manual?.completedBy?.id === owner.id, msg(r));
check('map + plan: Set in order in progress', step(areaA, '4.1').status === 'DONE' && areaA.setInOrderStatus === 'IN_PROGRESS', areaA.setInOrderStatus);
await db.routineItem.create({ data: { tenantId: locA.tenantId, locationId: locA.id, kind: 'SHADOW_TOOL', text: 'ISO spanner', category: 'S2_SET_IN_ORDER' } });
r = await req('GET', `/projects/${P}`, { token: OWNER });
areaA = r.data.areas.find((a) => a.id === areaA.id);
check('shadow board set up: Set in order done', areaA.setInOrderStatus === 'DONE', step(areaA, '4.3').detail);
r = await req('PUT', `/projects/${P}/steps/4.2`, { token: OWNER, body: { areaId: areaA.id, done: false } });
check('removing the confirmation reopens Set in order', r.data.areas.find((a) => a.id === areaA.id).setInOrderStatus === 'IN_PROGRESS');
r = await req('PUT', `/projects/${P}/steps/2.2`, { token: COORD, body: { areaId: areaA.id, done: true } });
check('automatic steps cannot be confirmed by hand', r.status === 400, msg(r));
r = await req('PUT', `/projects/${P}/steps/1.3`, { token: OWNER, body: { done: true } });
check('project steps are confirmed by managers only', r.status === 403, msg(r));
r = await req('PUT', `/projects/${P}/steps/1.3`, { token: COORD, body: { done: true, note: 'ISO resources' } });
check('coordinator confirms 1.3', r.status === 200 && r.data.projectSteps.find((s) => s.key === '1.3').status === 'DONE', msg(r));
r = await req('PUT', `/projects/${P}/steps/9.9`, { token: COORD, body: { done: true } });
check('unknown step is 404', r.status === 404, msg(r));

// --- Storyboard slide ---
r = await req('PATCH', `/projects/${P}/areas/${areaA.id}`, { token: OWNER, body: { beforePhotoUrl: await photo('#884444') } });
areaA = r.data.areas.find((a) => a.id === areaA.id);
check('before photo uploaded and stored as a file', r.status === 200 && /\/api\/v1\/files\//.test(areaA.slide.beforePhotoUrl ?? '') && step(areaA, '2.2').status === 'DONE', msg(r));
r = await req('PATCH', `/projects/${P}/areas/${areaA.id}`, { token: OWNER, body: { proposedAfterPhotoUrl: '/api/v1/files/00000000-0000-4000-8000-000000000000' } });
check('a photo that is not this organization\'s file is rejected', r.status === 400, msg(r));
r = await req('PATCH', `/projects/${P}/areas/${areaA.id}`, {
  token: OWNER,
  body: {
    proposedAfterPhotoUrl: await photo('#448844'),
    beforeCaption: 'ISO cluttered bench',
    afterCaption: 'ISO tidy bench',
    keyImprovements: ['ISO shadow board', '  ', 'ISO floor marking'],
    expectedBenefits: ['ISO faster changeover'],
    sustainmentPoints: ['ISO daily check', 'ISO monthly audit'],
  },
});
areaA = r.data.areas.find((a) => a.id === areaA.id);
check('slide text saved; blank points dropped', r.status === 200 && areaA.slide.keyImprovements.length === 2 && areaA.slide.afterCaption === 'ISO tidy bench', msg(r));
check('uploaded proposed photo is marked as an upload', areaA.slide.proposedAfterSource === 'UPLOAD');
check('complete slide: storyboard step 2.4 done', areaA.slide.complete && step(areaA, '2.4').status === 'DONE', step(areaA, '2.4').detail);
r = await req('POST', `/projects/${P}/areas/${areaA.id}/proposed-after`, { token: OWNER });
check('AI picture refused while not set up', r.status === 400, msg(r));
r = await req('POST', `/projects/${P}/areas/${areaA.id}/suggest-text`, { token: OWNER });
check('AI-written points refused while not set up', r.status === 400, msg(r));

// --- Export ---
r = await req('GET', `/projects/${P}/storyboard?format=pdf`, { token: AUDITOR });
check('storyboard exports as PDF', r.status === 200 && r.type.includes('pdf') && r.bytes.subarray(0, 4).toString() === '%PDF', `${r.status} ${r.type}`);
r = await req('GET', `/projects/${P}/storyboard?format=pptx`, { token: AUDITOR });
check('storyboard exports as PowerPoint', r.status === 200 && r.type.includes('presentationml') && r.bytes.subarray(0, 2).toString() === 'PK', `${r.status} ${r.type}`);
r = await req('GET', `/projects/${P}/storyboard?format=pdf&areaId=${areaA.id}`, { token: OWNER });
check('one area exports on its own', r.status === 200 && r.bytes.length > 1000, `${r.status}`);
r = await req('GET', `/projects/${P}/storyboard?format=docx`, { token: OWNER });
check('unknown export format rejected', r.status === 400, msg(r));
await new Promise((res) => setTimeout(res, 300));
const exported = await db.activityLog.findFirst({ where: { action: 'EXPORT_STORYBOARD', entityId: P }, orderBy: { createdAt: 'desc' } });
check('exports are written to the activity trail', !!exported);

// --- Plan dates, areas, delete ---
r = await req('PUT', `/projects/${P}/phases`, { token: COORD, body: { phases: [{ phase: 1, plannedStart: '2026-03-10', plannedEnd: '2026-03-01' }] } });
check('phase ending before it starts rejected', r.status === 400, msg(r));
r = await req('PUT', `/projects/${P}/phases`, { token: COORD, body: { phases: [{ phase: 2, plannedStart: start, plannedEnd: end }] } });
check('phase dates can overlap', r.status === 200 && r.data.phases[1].plannedEnd.slice(0, 10) === end, msg(r));
r = await req('POST', `/projects/${P}/phases/reset`, { token: COORD });
check('phase dates recalculated from the project dates', r.status === 200 && r.data.phases[1].plannedEnd.slice(0, 10) !== end, msg(r));
r = await req('PATCH', `/projects/${P}`, { token: COORD, body: { sortingCriteria: 'ISO criteria', redTagAreaId: locB.id, kaizenStartDate: start, kaizenEndDate: start } });
check('sorting criteria, red-tag area and kaizen days complete 3.1, 3.2, 1.4', ['1.4', '3.1', '3.2'].every((k) => r.data.projectSteps.find((s) => s.key === k).status === 'DONE'), msg(r));
r = await req('DELETE', `/projects/${P}/areas/${areaB.id}`, { token: COORD });
check('area removed from the project', r.status === 200 && r.data.areas.length === 1, msg(r));
r = await req('POST', `/projects/${P}/areas`, { token: COORD, body: { locationIds: [locB.id, locA.id] } });
check('area added back (existing ones ignored)', r.status === 200 && r.data.areas.length === 2, msg(r));
r = await req('DELETE', `/projects/${P}`, { token: OWNER });
check('area owner cannot delete the project', r.status === 403, msg(r));
r = await req('DELETE', `/projects/${P}`, { token: COORD });
check('coordinator deletes the project', r.status === 200, msg(r));
check('deleted project is gone from the list', !(await req('GET', '/projects', { token: COORD })).data.some((p) => p.id === P));
check('deleted project is 404', (await req('GET', `/projects/${P}`, { token: COORD })).status === 404);

await db.$disconnect();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
