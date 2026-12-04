import { Router, type IRouter } from "express";
import { GetGridCurvesResponse } from "@workspace/api-zod";
import { getGridCurves } from "../lib/grid-curves";
import { isValidGridRequest, type GridInterval } from "../lib/grid-curves-data";

const router: IRouter = Router();

router.get("/grid-curves", async (req, res): Promise<void> => {
  const { startDate, endDate, interval } = req.query;
  if (!isValidGridRequest(startDate, endDate, interval)) {
    res.status(400).json({
      error: "Provide one valid startDate and endDate (YYYY-MM-DD) and interval (15min, day, or month). The period must be ordered, not in the future, and within the interval's supported range.",
    });
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  res.json(GetGridCurvesResponse.parse(
    await getGridCurves(startDate, endDate as string, interval as GridInterval),
  ));
});

export default router;
