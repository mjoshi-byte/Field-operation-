import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { getSchemaStatus } from "../lib/schema-status";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const schema = getSchemaStatus();
  const data = HealthCheckResponse.parse({
    status: schema.state === "ok" || schema.state === "pending" ? "ok" : "degraded",
    databaseSchema: schema,
  });
  res.json(data);
});

export default router;
