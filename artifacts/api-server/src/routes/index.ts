import { Router, type IRouter } from "express";
import healthRouter from "./health";
import powerDashboardRouter from "./power-dashboard";
import gridCurvesRouter from "./grid-curves";

const router: IRouter = Router();

router.use(healthRouter);
router.use(powerDashboardRouter);
router.use(gridCurvesRouter);

export default router;
