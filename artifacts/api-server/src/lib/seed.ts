import { eq, sql } from "drizzle-orm";
import {
  db,
  usersTable,
  quizzesTable,
  ojtDayProgressTable,
  ojtEventsTable,
  certificatesTable,
  quizAttemptsTable,
  updatesTable,
  libraryItemsTable,
  activityTable,
} from "@workspace/db";
import { OJT_CHECKLIST, FINAL_QUIZ, dayKeys } from "./checklist";
import { logger } from "./logger";

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);

export async function ensureSeed(): Promise<void> {
  const [finalQuiz] = await db.select().from(quizzesTable).where(eq(quizzesTable.kind, "ojt_final"));
  let finalQuizId = finalQuiz?.id;
  if (!finalQuiz) {
    const [q] = await db
      .insert(quizzesTable)
      .values({ title: FINAL_QUIZ.title, description: FINAL_QUIZ.description, kind: "ojt_final", passMark: FINAL_QUIZ.passMark, allowRetake: true, questions: FINAL_QUIZ.questions })
      .returning();
    finalQuizId = q.id;
  }

  const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(usersTable);
  if (count === 0) await seedExamples(finalQuizId!);
  await ensureInitialAdmin();
}

/** Makes sure the first admin (from INITIAL_ADMIN_EMAIL) can always sign in, so people can be added. */
async function ensureInitialAdmin(): Promise<void> {
  const email = process.env.INITIAL_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) {
    logger.warn("INITIAL_ADMIN_EMAIL is not set; only existing people can sign in");
    return;
  }
  const [existing] = await db.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`);
  if (existing) return;
  const local = email.split("@")[0].replace(/[._-]+/g, " ");
  const name = local.replace(/\b\w/g, (c) => c.toUpperCase());
  await db.insert(usersTable).values({ name, email, city: "Bangalore", language: "en", role: "admin" });
  logger.info("Created the initial admin account");
}

async function seedExamples(finalQuizId: number): Promise<void> {
  logger.info("Seeding example data");

  const staff = await db
    .insert(usersTable)
    .values([
      { name: "Khalid Rahman", email: "khalid.rahman@example.com", mobile: "9800000001", city: "Bangalore", language: "en", role: "admin" },
      { name: "Priya Nair", email: "priya.nair@example.com", mobile: "9800000002", city: "Bangalore", language: "en", role: "supervisor" },
      { name: "Ravi Kumar", email: "ravi.kumar@example.com", mobile: "9800000003", city: "Hyderabad", language: "te", role: "trainer" },
    ])
    .returning();
  const trainer = staff[2].name;

  const fos = await db
    .insert(usersTable)
    .values([
      { name: "Arjun Patil", email: "arjun.patil@example.com", mobile: "9811111101", city: "Bangalore", language: "kn", role: "fo", stage: "ojt", shadowingFoName: "Imran Shaikh", createdAt: hoursAgo(72) },
      { name: "Sneha Reddy", email: "sneha.reddy@example.com", mobile: "9811111102", city: "Hyderabad", language: "te", role: "fo", stage: "ojt", shadowingFoName: "Imran Shaikh", createdAt: hoursAgo(96) },
      { name: "Mohit Sharma", email: "mohit.sharma@example.com", mobile: "9811111103", city: "Pune", language: "mr", role: "fo", stage: "ojt", shadowingFoName: "Imran Shaikh", createdAt: hoursAgo(150), ojtCompletedAt: hoursAgo(5) },
      { name: "Lakshmi Gowda", email: "lakshmi.gowda@example.com", mobile: "9811111104", city: "Bangalore", language: "kn", role: "fo", stage: "ojt", shadowingFoName: "Arjun Patil", createdAt: hoursAgo(10) },
      { name: "Imran Shaikh", email: "imran.shaikh@example.com", mobile: "9811111105", city: "Mumbai", language: "hi", role: "fo", stage: "production", createdAt: hoursAgo(600), ojtCompletedAt: hoursAgo(480), productionMovedAt: hoursAgo(470), productionMovedByName: staff[1].name },
    ])
    .returning();
  const [arjun, sneha, mohit, lakshmi, imran] = fos;

  const all = (d: number) => dayKeys(OJT_CHECKLIST[d - 1]);
  const approved = (userId: number, d: number, h: number) => ({ userId, dayNumber: d, status: "approved", checked: all(d), submittedAt: hoursAgo(h + 2), reviewedAt: hoursAgo(h), reviewerName: trainer });
  await db.insert(ojtDayProgressTable).values([
    approved(arjun.id, 1, 30),
    { userId: arjun.id, dayNumber: 2, status: "submitted", checked: all(2), submittedAt: hoursAgo(3) },
    approved(sneha.id, 1, 70),
    approved(sneha.id, 2, 46),
    { userId: sneha.id, dayNumber: 3, status: "needs_redo", checked: all(3).slice(0, 7), redoCount: 1, comment: "The EOD report was missing total hours and device status. Please resend it with both and tick again.", submittedAt: hoursAgo(26), reviewedAt: hoursAgo(20), reviewerName: trainer },
    ...[1, 2, 3, 4, 5].map((d) => approved(mohit.id, d, 130 - d * 25)),
    ...[1, 2, 3, 4, 5].map((d) => approved(imran.id, d, 600 - d * 24)),
    { userId: lakshmi.id, dayNumber: 1, status: "in_progress", checked: ["0-0", "0-1"] },
  ]);
  await db.insert(ojtEventsTable).values([
    { userId: arjun.id, dayNumber: 1, action: "submitted", actorName: arjun.name, createdAt: hoursAgo(32) },
    { userId: arjun.id, dayNumber: 1, action: "approved", actorName: trainer, comment: "Clean pre-check video. Good job.", createdAt: hoursAgo(30) },
    { userId: arjun.id, dayNumber: 2, action: "submitted", actorName: arjun.name, createdAt: hoursAgo(3) },
    { userId: sneha.id, dayNumber: 3, action: "submitted", actorName: sneha.name, createdAt: hoursAgo(26) },
    { userId: sneha.id, dayNumber: 3, action: "needs_redo", actorName: trainer, comment: "The EOD report was missing total hours and device status. Please resend it with both and tick again.", createdAt: hoursAgo(20) },
    { userId: mohit.id, dayNumber: 5, action: "approved", actorName: trainer, comment: "Fully independent today. Ready for the final quiz.", createdAt: hoursAgo(5) },
  ]);
  const [att] = await db.insert(quizAttemptsTable).values({ userId: imran.id, quizId: finalQuizId!, answers: FINAL_QUIZ.questions.map((q) => q.correctIndex), score: 100, passed: true, createdAt: hoursAgo(478) }).returning();
  await db.insert(certificatesTable).values({ userId: imran.id, quizScore: 100, certificateNumber: `FO-OJT-2026-${String(imran.id).padStart(4, "0")}-${String(att.id).padStart(4, "0")}`, issuedAt: hoursAgo(478) });

  const [uq] = await db
    .insert(quizzesTable)
    .values({
      title: "New 30-minute status photo format - Quiz",
      kind: "update",
      passMark: 70,
      allowRetake: true,
      createdAt: hoursAgo(20),
      questions: [
        { question: "What must be visible in every 30-minute status photo?", options: ["Only the worker", "Green rig tag and collector screen metadata", "The FO's selfie", "The business signboard"], correctIndex: 1 },
        { question: "Where do you send the 30-minute status photo?", options: ["To the IC group", "To the worker", "Nowhere, keep it on your phone", "To the business owner"], correctIndex: 0 },
        { question: "If the tag is blurry in the photo, you should:", options: ["Send it anyway", "Retake the photo with a sharp tag before sending", "Skip that check", "Wait for the next 30 minutes"], correctIndex: 1 },
      ],
    })
    .returning();
  await db.insert(updatesTable).values({
    title: "New 30-minute status photo format",
    description: "From this week every 30-minute status photo must show the green rig tag and the collector screen together.",
    body: "Team,\n\nStarting this week, every 30-minute status photo must clearly show two things in one frame:\n\n1. The green rig tag, sharp and readable.\n2. The collector screen with the Instacore unit ID and worker details visible.\n\nIf the tag is blurry, retake the photo before sending. Send the photo to your IC group within 2 minutes of the check.\n\nThis helps the review team match evidence to sessions faster. Thank you.",
    contentType: "document",
    quizId: uq.id,
    publishedByName: staff[1].name,
    publishedAt: hoursAgo(20),
  });

  await db.insert(quizzesTable).values({
    title: "Rig safety refresher",
    description: "A quick five-question check on safe rig mounting and removal.",
    kind: "standalone",
    passMark: 80,
    allowRetake: true,
    createdAt: hoursAgo(8),
    questions: [
      { question: "Before mounting, the rig battery should be at:", options: ["At least 20%", "At least 50%", "100%", "It does not matter"], correctIndex: 2 },
      { question: "Cables over the shoulder should be:", options: ["Twisted together", "Routed straight and clean", "Taped to the worker's skin", "Left hanging"], correctIndex: 1 },
      { question: "Where do head and wrist cameras go after removal?", options: ["In the main storage bag", "In the rig pouch with cables straight", "In your pocket", "On the table at the site"], correctIndex: 1 },
      { question: "What should you share with IC after mounting the rig?", options: ["A setup verification photo", "Nothing", "The worker's ID", "A voice note"], correctIndex: 0 },
      { question: "If a camera shows a warning during the session you should:", options: ["Ignore it", "Troubleshoot using the SOP and inform IC if it persists", "End the session immediately", "Unplug all cables"], correctIndex: 1 },
    ],
  });

  await db.insert(libraryItemsTable).values([
    { title: "Rig pre-check SOP", topic: "Rig handling", contentType: "document", body: "1. Lay the rig on a clean surface.\n2. Check head, chest and wrist camera lenses for scratches or dust; zoom in on each lens in your video.\n3. Power on and confirm the rig shows as working in the mobile app.\n4. Show the device ID / IC number clearly on camera.\n5. Confirm battery is at 100%.", updatedAt: hoursAgo(200) },
    { title: "Installing the rig on a worker", topic: "Rig handling", contentType: "video", body: "Step-by-step: chest harness first, then head camera, then wrist camera. Keep cables straight along the shoulder. Check the head camera angle shows both hands and the workspace. Record the full installation as your installation video.", updatedAt: hoursAgo(150) },
    { title: "IW Lens worker signup", topic: "Apps", contentType: "slides", body: "Open IW Lens and tap \"Outside US & Canada? Log in here\". Enter the worker's first name, last name, email and phone. Verify the OTP. Check the Head, Chest and Wrist previews for framing before starting.", updatedAt: hoursAgo(120) },
    { title: "Prism visit start and evidence rounds", topic: "Apps", contentType: "document", body: "Open the scheduled visit and tap Start visit at the site. Capture the site photo (GPS foreground sampling must confirm). Photograph the collector screen showing the Instacore unit ID and worker details. Upload evidence rounds at the required intervals. End the visit at the business location before you leave.", updatedAt: hoursAgo(90) },
    { title: "SOD, MOD and EOD report templates", topic: "Reporting", contentType: "document", body: "SOD: Date, FO/DC names, Business ID, devices count, worker contact, Instacore ID.\nMOD: active progress and interim milestones.\nEOD: total hours achieved, device status, task description.", updatedAt: hoursAgo(60) },
    { title: "NSFW and minor escalation protocol", topic: "Safety and escalation", contentType: "pdf", body: "Watch for: child labour, any child present, pornography, drugs, nudity. If a minor under 18 or NSFW content appears, stop recording immediately and notify IC with the reason. Secure the SD card if content was recorded; trigger email escalation only if recorded. Never share, download or forward footage.", updatedAt: hoursAgo(30) },
  ]);

  await db.insert(activityTable).values([
    { actorName: staff[0].name, action: "user_added", summary: "Added Lakshmi Gowda (FO, OJT) in Bangalore", createdAt: hoursAgo(10) },
    { actorName: trainer, action: "day_approved", summary: "Approved Day 5 (Independent rig handling) for Mohit Sharma", createdAt: hoursAgo(5) },
    { actorName: trainer, action: "ojt_complete", summary: "Mohit Sharma completed all five OJT days and is eligible for Production", createdAt: hoursAgo(5) },
    { actorName: staff[1].name, action: "update_published", summary: 'Published update "New 30-minute status photo format"', createdAt: hoursAgo(20) },
    { actorName: trainer, action: "day_sent_back", summary: "Sent back Day 3 for Sneha Reddy: EOD report missing total hours", createdAt: hoursAgo(20) },
    { actorName: arjun.name, action: "day_submitted", summary: "Submitted Day 2 (Rig handling and apps) for review", createdAt: hoursAgo(3) },
  ]);
}
