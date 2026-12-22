import { Router, type IRouter } from "express";
import healthRouter from "./health";
import storageRouter from "./storage";
import catalogueRouter from "./catalogue";
import submissionsRouter from "./submissions";
import listingsRouter from "./listings";
import sharePagesRouter from "./sharePages";
import checkoutRouter from "./checkout";
import adminRouter from "./admin";
import trackingRouter from "./tracking";

const router: IRouter = Router();

router.use(healthRouter);
router.use(storageRouter);
router.use(catalogueRouter);
router.use(submissionsRouter);
router.use(listingsRouter);
router.use(sharePagesRouter);
router.use(checkoutRouter);
router.use(adminRouter);
router.use(trackingRouter);

export default router;
