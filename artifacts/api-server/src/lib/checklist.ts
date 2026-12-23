export type ChecklistItem = { title: string; subchecks: string[] };
export type ChecklistDay = { dayNumber: number; title: string; items: ChecklistItem[] };

export const OJT_CHECKLIST: ChecklistDay[] = [
  {
    dayNumber: 1,
    title: "Rig handling",
    items: [
      { title: "Pre-check the rig", subchecks: ["All camera and lens shown properly (zoomed)", "Working of the rig shown in the mobile", "Device id or IC number visible"] },
      { title: "Pack the rig correctly", subchecks: ["Camera cables not bent", "Chest camera clipped properly"] },
      { title: "Install and remove the rig safely", subchecks: ["Step by step procedure followed", "Head camera angle", "No cables entangled with each other", "Installation video done"] },
      { title: "Repack after use", subchecks: ["Camera cables not bent", "Chest camera clipped properly"] },
    ],
  },
  {
    dayNumber: 2,
    title: "Rig handling and apps",
    items: [
      { title: "Repeat the Day 1 workflow", subchecks: ["Pre-check, rig tag, and camera lens inspection completed", "Step-by-step rig installation on the worker followed", "Head, chest, and wrist camera cables routed straight without entanglement", "Installation video completed and shared"] },
      { title: "Use IW Lens correctly", subchecks: ["Worker signup initiated via \"Outside US & Canada? Log in here\"", "Worker first name, last name, email, and phone number entered", "OTP verified and worker logged in successfully", "Camera preview checked for Head, Chest, and Wrist feeds (framing and positioning verified)"] },
      { title: "Use Prism correctly", subchecks: ["Scheduled visit opened and Start visit initiated at the site", "Site photo captured and confirmed via GPS foreground sampling", "Collector screen photographed showing legible Instacore unit ID and worker details", "Evidence rounds uploaded with required site and collector screen photos"] },
      { title: "Complete required status checks", subchecks: ["First 30-minute status check completed and validated", "Camera indicator verified (solid red status confirmed)", "Rig removal, post-check, and repacking done properly"] },
    ],
  },
  {
    dayNumber: 3,
    title: "Reporting and cadence",
    items: [
      { title: "Complete the field workflow", subchecks: ["Pre-check, setup, and safe rig mounting completed on time", "Live recording initiated without cable tension or FOV obstructions", "Post-session rig removal and safe repacking executed"] },
      { title: "Submit required reports", subchecks: ["SOD sent with Date, FO/DC names, Business ID, Devices count, Worker contact, and Instacore ID", "MOD status shared reflecting active progress and interim milestones", "EOD report submitted with total hours achieved, device status, and task description"] },
      { title: "Send cadence updates on time", subchecks: ["Rig setup proof photo transmitted immediately after mounting", "30-minute status dispatches sent with green rig tag and screen metadata visible", "2-hour formal progress updates sent to IC without delay"] },
      { title: "Ensure reports match evidence", subchecks: ["Logged recording time strictly aligns with Prism session duration", "Device ID and OS version in photos match SOD/EOD details", "Prism visit ended at the business location before departing for the office"] },
    ],
  },
  {
    dayNumber: 4,
    title: "Observation and field quality",
    items: [
      { title: "Complete the field workflow", subchecks: ["Rig setup verified with worker performing assigned task", "Prism visit started and start evidence uploaded on-site", "Regular evidence rounds captured at required intervals", "Clean EOD pack-up and return to office completed"] },
      { title: "Observe rig use and recording during the session", subchecks: ["Workspace and assigned task clearly visible within viewfinder", "Both hands and fingers clearly visible during task execution (no blocking)", "Camera stability maintained (no excessive swinging, shaking, or wrong angles)", "No PII captured in camera view during operations"] },
      { title: "Report actual errors or SOP deviations", subchecks: ["Hardware or connection issues (Ethernet, SD card, Power Bank) resolved via SOP", "Clear proof captured and IC informed immediately of persistent errors or business issues", "Zero partial or fake recordings created"] },
      { title: "Escalate potential NSFW concerns through the correct process", subchecks: ["Signals actively monitored: child labour, any child present, pornography, drugs, nudity", "Recording stopped immediately if minor under 18 or NSFW content appears", "IC notified instantly regarding the incident and reason", "SD card secured if content was recorded; email escalation triggered only if recorded", "Strict protocol followed: no sharing, downloading, or forwarding of footage"] },
    ],
  },
  {
    dayNumber: 5,
    title: "Independent rig handling",
    items: [
      { title: "Complete the full workflow without assistance", subchecks: ["Handled daily plan confirmation and gear collection independently", "Traveled to site and coordinated directly with business owner and worker", "Completed all Prism and IW Lens operations end-to-end"] },
      { title: "Perform pre-check, packing and installation", subchecks: ["Rig condition, 100% battery, and camera lens integrity independently verified", "Rig mounted and centered on worker with clean shoulder cable routing", "Lens angles and unobstructed field of view confirmed", "Rig setup verification photo shared with IC"] },
      { title: "Check recording during the session", subchecks: ["30-minute status photos captured with sharp tag and screen visibility", "2-hour milestone updates transmitted to IC", "Troubleshooting executed independently for any software/hardware warnings"] },
      { title: "Remove, post-check and repack the rig", subchecks: ["Rig carefully unstrapped and detached from the data collector", "Head and wrist cameras placed safely in rig pouch; cables kept straight", "No cameras left inside the main storage bag", "Equipment returned in fully functional order without damage"] },
      { title: "Submit required evidence and reports", subchecks: ["Accurate SOD, cadence updates, and EOD report delivered on time", "Prism visit closed on-site before leaving the business location", "SD card, power bank, and rig handed over to IM/office with logs intact"] },
    ],
  },
];

export const TOTAL_DAYS = OJT_CHECKLIST.length;
export const MAX_REDOS = 2;

export function dayKeys(day: ChecklistDay): string[] {
  return day.items.flatMap((item, i) => item.subchecks.map((_, j) => `${i}-${j}`));
}

export const FINAL_QUIZ = {
  title: "Final OJT Assessment",
  description: "Pass this quiz after all five OJT days are approved to earn your certificate of completion.",
  passMark: 70,
  questions: [
    { question: "Before installing the rig, what must be visible in the pre-check?", options: ["Only the worker's face", "All cameras and lenses (zoomed), rig working on mobile, and device/IC number", "The business owner's ID card", "Nothing, the pre-check is optional"], correctIndex: 1 },
    { question: "How should camera cables be handled when packing the rig?", options: ["Folded tightly to save space", "Kept straight and not bent", "Wrapped around the chest camera", "Left loose in the bag"], correctIndex: 1 },
    { question: "What does a solid red camera indicator confirm?", options: ["The battery is empty", "The camera is recording", "The SD card is missing", "The rig is switched off"], correctIndex: 1 },
    { question: "How often must status dispatches be sent during a session?", options: ["Every 30 minutes, with 2-hour formal progress updates", "Only at the end of the day", "Once an hour", "Only when there is a problem"], correctIndex: 0 },
    { question: "Which report includes total hours achieved, device status and task description?", options: ["SOD", "MOD", "EOD", "None of these"], correctIndex: 2 },
    { question: "Where must the Prism visit be ended?", options: ["At the office", "At home", "At the business location before leaving", "Anywhere, it does not matter"], correctIndex: 2 },
    { question: "A child under 18 appears in the camera view. What do you do first?", options: ["Keep recording and inform IC later", "Stop recording immediately and notify IC", "Delete the footage yourself", "Ask the worker to move the child and continue"], correctIndex: 1 },
    { question: "What may you do with recorded footage?", options: ["Share it with the team on chat", "Download a copy for backup", "Never share, download or forward it", "Forward it to the business owner"], correctIndex: 2 },
    { question: "During recording, what must be clearly visible?", options: ["The worker's face", "Both hands and fingers and the workspace", "The ceiling", "The FO's phone"], correctIndex: 1 },
    { question: "At the end of the day, what is handed over to the IM/office?", options: ["Only the rig", "SD card, power bank and rig with logs intact", "Nothing", "Only the SD card"], correctIndex: 1 },
  ],
};
