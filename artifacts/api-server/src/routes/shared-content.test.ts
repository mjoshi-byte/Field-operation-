import { expect, test, vi } from 'vitest';
import { sql } from 'drizzle-orm';
import { db } from '@workspace/db';
import updates from './updates';
import quizzes from './quizzes';
import library from './library';

// Exercise the actual reader queries against transaction-local fixtures only.
test('reader routes respect assignments, publication, deletion and supervisor-only folders', async () => {
  await db.transaction(async tx => {
    for (const name of ['updates','update_receipts','quiz_attempts','library_items','library_acks','library_batches']) {
      await tx.execute(sql`create temp table ${sql.identifier(name)} (like public.${sql.identifier(name)} including defaults) on commit drop`);
    }
    await tx.execute(sql`insert into pg_temp.updates (id,title,description,body,content_type,quiz_id,published_by_name,recipient_ids,published_at) values
      (1,'Assigned','','Read me','document',1,'Staff','[7]',now() - interval '1 day'),
      (2,'Later','','Secret','document',2,'Staff',null,now() + interval '1 day')`);
    await tx.execute(sql`insert into pg_temp.library_items (id,title,topic,folder,content_type,body,supervisor_only,parent_id,language) values
      (3,'Guide','Safety','A/B','document','Read me',false,null,'en'),
      (4,'Private','Safety','A/B','document','Staff only',true,null,'en'),
      (5,'Translation','Safety','A/B','document','Text',false,3,'hi')`);
    const detail = updates.stack.find(l => l.route?.path === '/users/:userId/updates/:updateId')!.route!.stack[0]!.handle;
    const list = library.stack.find(l => l.route?.path === '/library')!.route!.stack[0]!.handle;
    const read = (id: number, updateId: number) => Reflect.apply(detail, null, [{me:{id,role:'fo'}, params:{userId:String(id),updateId:String(updateId)}},res]);
    const res = {json:vi.fn()};
    const spy = vi.spyOn(db,'select').mockImplementation(tx.select.bind(tx));
    try {
      await expect(read(8,1)).rejects.toMatchObject({status:404});
      await expect(read(7,2)).rejects.toMatchObject({status:404});
      await expect(read(7,99)).rejects.toMatchObject({status:404});
      expect(res.json).not.toHaveBeenCalled();
      await read(7,1);
      expect(res.json).toHaveBeenLastCalledWith(expect.objectContaining({title:'Assigned',userStatus:'new',acknowledgedAt:null}));
      await Reflect.apply(list,null,[{me:{role:'fo',id:7},query:{}},res]);
      expect(res.json).toHaveBeenLastCalledWith([expect.objectContaining({id:3,folder:'A/B',acknowledgedAt:null,versions:[expect.objectContaining({language:'hi'})]})]);
      await Reflect.apply(list,null,[{me:{role:'supervisor',id:9},query:{}},res]);
      expect(res.json).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({id:4})]));
      await tx.execute(sql`delete from pg_temp.library_items where id=3`);
      await Reflect.apply(list,null,[{me:{role:'fo',id:7},query:{}},res]);
      expect(res.json).toHaveBeenLastCalledWith([]);
    } finally { spy.mockRestore(); }
  });
});


test('quiz reads enforce assignment and acknowledgement without exposing keys or starting attempts', async () => {
  await db.transaction(async tx => {
    for (const name of ['quizzes','updates','update_receipts','quiz_attempts']) {
      await tx.execute(sql`create temp table ${sql.identifier(name)} (like public.${sql.identifier(name)} including defaults) on commit drop`);
    }
    const questions = JSON.stringify([{question:'Private',options:['A','B'],correctIndex:1}]);
    await tx.execute(sql`insert into pg_temp.quizzes (id,title,kind,questions,audience,recipient_ids) values
      (1,'Assigned','standalone',${questions},'{"all":false,"userIds":[7]}','[7]'),
      (2,'Supervisors','standalone',${questions},'{"supervisors":true}',null),
      (3,'Update','update',${questions},'{"all":true}',null),
      (4,'Active','standalone',${questions},'{"all":true}',null),
      (5,'Final','ojt_final',${questions},'{"all":true}',null)`);
    await tx.execute(sql`insert into pg_temp.updates (id,title,description,body,content_type,quiz_id,published_by_name,recipient_ids,published_at) values
      (99,'Post','','Read me','document',3,'Staff','[7]',now() - interval '1 day')`);
    const detail = quizzes.stack.find(l => l.route?.path === '/quizzes/:quizId')!.route!.stack[0]!.handle;
    const res = {json:vi.fn()};
    const read = (quizId:string,id=7,role='fo',stage='active') => Reflect.apply(detail,null,[{me:{id,role,stage},params:{quizId}},res]);
    const spy = vi.spyOn(db,'select').mockImplementation(tx.select.bind(tx));
    try {
      await expect(read('1bad')).rejects.toMatchObject({status:404});
      await expect(read('1',8)).rejects.toMatchObject({status:404});
      await expect(read('2')).rejects.toMatchObject({status:404});
      await expect(read('4',9,'supervisor')).rejects.toMatchObject({status:404});
      await expect(read('4',7,'fo','ojt')).rejects.toMatchObject({status:404});
      await expect(read('3',8)).rejects.toMatchObject({status:404});
      await expect(read('3')).rejects.toMatchObject({status:403});
      expect(res.json).not.toHaveBeenCalled();
      await tx.execute(sql`insert into pg_temp.update_receipts (id,update_id,user_id,opened_at,acknowledged_at) values (1,99,7,now(),now())`);
      await read('3');
      await read('1');
      await read('2',9,'supervisor');
      expect(res.json.mock.calls.map(([q]) => q.id)).toEqual([3,1,2]);
      expect(JSON.stringify(res.json.mock.calls)).not.toContain('correctIndex');
      expect((await tx.execute(sql`select * from pg_temp.quiz_attempts`)).rows).toEqual([]);
      const status = quizzes.stack.find(l => l.route?.path === '/quizzes/:quizId/status')!.route!.stack[0]!.handle;
      const check = (quizId:string,id=7,role='fo',stage='active') =>
        Reflect.apply(status,null,[{me:{id,role,stage},params:{quizId},query:{userId:8}},res]);
      for (const id of ['1bad','2','3','5','99']) await expect(check(id)).rejects.toMatchObject({status:404});
      await expect(check('1',8)).rejects.toMatchObject({status:404});
      await expect(check('4',7,'fo','ojt')).rejects.toMatchObject({status:404});
      for (const role of ['supervisor','admin','trainer','qa']) await expect(check('4',9,role)).rejects.toMatchObject({status:404});
      await check('2',9,'supervisor');
      expect(res.json).toHaveBeenLastCalledWith(expect.objectContaining({supervisors:true,attemptCount:0,bestScore:null,passed:false}));
      await tx.execute(sql`insert into pg_temp.quiz_attempts (id,user_id,quiz_id,answers,score,passed) values
        (1,7,1,'[]',80,true),(2,7,1,'[]',30,false),(3,8,1,'[]',100,true),(4,7,4,'[]',95,true)`);
      await check('1',7,'fo','ojt');
      expect(res.json).toHaveBeenLastCalledWith({id:1,title:'Assigned',description:null,kind:'standalone',
        supervisors:false,allowRetake:true,passMark:70,attemptCount:2,bestScore:80,passed:true});
      expect((await tx.execute(sql`select recipient_ids from pg_temp.quizzes where id=1`)).rows).toEqual([{recipient_ids:[7]}]);
    } finally { spy.mockRestore(); }
  });
});
