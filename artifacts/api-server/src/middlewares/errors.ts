import type { ErrorRequestHandler } from "express";
import { HttpError } from "../lib/http";

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err?.type === "entity.too.large" || err?.type === "parameters.too.many") {
    res.status(413).json({ error: "Request is too large." });
    return;
  }
  if (err?.type === "entity.parse.failed") {
    res.status(400).json({ error: "Invalid request body." });
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  req.log.error({ err }, "Unhandled error");
  res.status(500).json({ error: "Something went wrong. Please try again." });
};
