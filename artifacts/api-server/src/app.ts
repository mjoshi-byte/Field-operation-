import express, { type Express } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { errorHandler } from "./middlewares/errors";
import { authMiddleware, requireAuth } from "./middlewares/authMiddleware";
import { checkOverdue } from "./lib/notify";

const app: Express = express();

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
// The workspace router adds loopback and private hops. Stop at the first
// untrusted address from the right, not at a fixed depth or the leftmost header.
app.set("trust proxy", ["loopback", "uniquelocal"]);
app.use(cors({ credentials: true, origin: true }));
app.use(cookieParser());
app.use("/api/users/:userId/ojt/days/:dayNumber/checks", express.json({ limit: "32kb" }));
app.use("/api/quizzes/:quizId/attempts", express.json({ limit: "8kb" }));
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));

app.use(authMiddleware);
// The published app sleeps when idle, so also run the (self-throttled) 72-hour check whenever someone uses it.
app.use((_req, _res, next) => {
  void checkOverdue();
  next();
});
app.use("/api", requireAuth, router);
app.use(errorHandler);

export default app;
