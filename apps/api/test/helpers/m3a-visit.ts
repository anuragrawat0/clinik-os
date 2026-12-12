import type { M2aHttp } from './m2a-http';

export const blankSoap = { subjective: null, objective: null, assessment: null, plan: null };

export async function openAndSignVisit(
  call: M2aHttp['call'],
  appointmentPath: string,
  cookie: string,
) {
  const opened = await call('post', `${appointmentPath}/encounter`, cookie).expect(201);
  const path = `${appointmentPath.split('/appointments/')[0]}/encounters/${opened.body.id}`;
  const workspace = await call('get', path, cookie).expect(200);
  await call('post', `${path}/soap-note/sign`, cookie)
    .set('If-Match', workspace.body.draft.etag)
    .expect(200);
  return { path, id: opened.body.id as string };
}
