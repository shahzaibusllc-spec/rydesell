import { Router, type IRouter } from "express";

const router: IRouter = Router();

router.get("/config/tracking", (_req, res): void => {
  res.json({
    metaPixelId: process.env.META_PIXEL_ID?.trim() || null,
    tiktokPixelId: process.env.TIKTOK_PIXEL_ID?.trim() || null,
    ga4Id: process.env.GA4_ID?.trim() || null,
  });
});

export default router;
