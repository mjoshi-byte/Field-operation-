import { afterEach, expect, it, vi } from 'vitest';
import { submitRig, type RigJob } from './rig-upload';
const api = vi.hoisted(() => ({requestRigMediaUploadUrl: vi.fn(), createRigMedia: vi.fn()}));
vi.mock('@workspace/api-client-react', () => api);
const job: RigJob = {city:'Pune', icName:'Test', icNumber:'IC-2', shift:'day', type:{key:'pre_check',label:'Pre-check',kind:'video'},file:new File(['video'],'clip.mp4',{type:'video/mp4'})};
const send = vi.fn();
function setup(stall=false) {
  vi.useFakeTimers();
  api.requestRigMediaUploadUrl.mockResolvedValue({uploadURL:'test',objectPath:'/objects/test'});
  vi.stubGlobal('XMLHttpRequest',class {
    upload = {onprogress: vi.fn()}; status=200;
    open() {} setRequestHeader() {} abort() {}
    onload = vi.fn(); onloadend = vi.fn();
    send(file:File) {
      send(file);
      setTimeout(()=>{
        this.upload.onprogress({lengthComputable:true,loaded:1,total:2});
        if(!stall){ this.onload(); this.onloadend(); }
      },1000);
    }
  });
}
afterEach(()=>{ vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetAllMocks(); });
it('recovers from upload setup 500, then retries QA submission without sending the video twice',async()=>{
  setup();
  api.requestRigMediaUploadUrl.mockRejectedValueOnce({status:500});
  api.createRigMedia.mockRejectedValueOnce(new Error('offline'));
  const update=vi.fn();
  const pending=submitRig(job,'video/mp4',update);
  await vi.advanceTimersByTimeAsync(2500);
  const failure=await pending;
  expect(update).toHaveBeenCalledWith('Uploading 50%',0.5);
  expect(failure?.error).toContain('not confirmed');
  expect(api.createRigMedia).toHaveBeenCalledTimes(1);
  expect(await submitRig(failure!.job,'video/mp4',update)).toBeNull();
  expect(send).toHaveBeenCalledTimes(1);
  expect(api.createRigMedia).toHaveBeenLastCalledWith(expect.objectContaining({icNumber:'IC-2',objectPath:'/objects/test'}),expect.anything());
});
it('stops a stalled transfer without submitting it',async()=>{
  setup(true);
  const result=expect(submitRig(job,'video/mp4',vi.fn())).rejects.toThrow('stalled');
  await vi.advanceTimersByTimeAsync(92000);
  await result;
  expect(api.createRigMedia).not.toHaveBeenCalled();
});
it('shows validation errors immediately without retries',async()=>{
  setup();
  api.requestRigMediaUploadUrl.mockRejectedValueOnce({status:400,data:{error:'Invalid video'}});
  await expect(submitRig(job,'video/mp4',vi.fn())).rejects.toThrow('Invalid video');
  expect(send).not.toHaveBeenCalled();
});

it('keeps the transferred file when copy capacity is full', async () => {
  setup();
  api.createRigMedia.mockRejectedValueOnce({status:429,data:{error:'Upload limit reached'}});
  const failure = await submitRig({...job, objectPath:'/objects/old'}, 'video/mp4', vi.fn());
  expect(failure?.job.objectPath).toBe('/objects/old');
  expect(send).not.toHaveBeenCalled();
});

it('offers a fresh manual upload after a consumed transfer', async () => {
  setup();
  api.createRigMedia.mockRejectedValueOnce({status:410,data:{error:'Upload missing or already used'}});
  const failure = await submitRig({...job, objectPath:'/objects/old'}, 'video/mp4', vi.fn());
  expect(failure?.error).toContain('already used');
  expect(failure?.job.objectPath).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
});

it('reuses one reservation through five interrupted uploads and resumes on retry', async () => {
  vi.useFakeTimers();
  api.requestRigMediaUploadUrl.mockResolvedValue({resumable:true, uploadURL:'test', objectPath:'/objects/test'});
  const ranges: string[] = [];
  let online = false;
  vi.stubGlobal('XMLHttpRequest', class {
    upload = {}; status = 200;
    onload = vi.fn(); onerror = vi.fn(); onloadend = vi.fn();
    open() {} getResponseHeader() { return null; }
    setRequestHeader(_: string, value: string) { ranges.push(value); }
    send() {
      if (online) { this.status = ranges.at(-1)?.includes('*') ? 308 : 200; this.onload(); }
      else this.onerror();
      this.onloadend();
    }
  });
  let retry = job;
  for (let n = 0; n < 5; n++) {
    const result = submitRig(retry, 'video/mp4', vi.fn());
    await vi.advanceTimersByTimeAsync(7000);
    retry = (await result)!.job;
    expect(retry.objectPath).toBeUndefined();
    expect(api.createRigMedia).not.toHaveBeenCalled();
  }
  online = true;
  expect(await submitRig(retry, 'video/mp4', vi.fn())).toBeNull();
  expect(ranges.slice(-2)).toEqual(['bytes */5', 'bytes 0-4/5']);
  expect(api.requestRigMediaUploadUrl).toHaveBeenCalledTimes(1);
  expect(api.createRigMedia).toHaveBeenCalledTimes(1);
});
