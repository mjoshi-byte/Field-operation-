import attendanceRouter from "./attendance";
import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import googleAuthRouter from "./google-auth";
import usersRouter from "./users";
import ojtRouter from "./ojt";
import quizzesRouter from "./quizzes";
import updatesRouter from "./updates";
import libraryRouter from "./library";
import dashboardRouter from "./dashboard";
import storageRouter from "./storage";
import notificationsRouter from "./notifications";
import rigMediaRouter from "./rig-media";
import googleConnectionRouter from "./google-connection";

const router: IRouter = Router();

router.use(healthRouter);
router.use(attendanceRouter);
router.use(authRouter);
router.use(googleAuthRouter);
router.use(usersRouter);
router.use(ojtRouter);
router.use(quizzesRouter);
router.use(updatesRouter);
router.use(libraryRouter);
router.use(dashboardRouter);
router.use(storageRouter);
router.use(notificationsRouter);
router.use(rigMediaRouter);
router.use(googleConnectionRouter);

export default router;
