import crypto from "node:crypto";
import PDFDocument from "pdfkit";
import type { PlaybookReportData } from "@workspace/db";
import { ObjectStorageService, objectStorageClient } from "./objectStorage";
import { logger } from "./logger";

const storageService = new ObjectStorageService();

function parseBucketAndObject(fullPath: string): { bucketName: string; objectName: string } {
  const normalized = fullPath.startsWith("/") ? fullPath : `/${fullPath}`;
  const parts = normalized.split("/");
  const bucketName = parts[1];
  const objectName = parts.slice(2).join("/");
  return { bucketName, objectName };
}

export async function renderAndStorePlaybookPdf(params: {
  report: PlaybookReportData;
  submissionId: number;
  orderId: number;
  ownerFacts: { fieldLabel: string; extractedValue: string; trustState: string }[];
  countryName: string;
}): Promise<string> {
  const pdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 48,
      bufferPages: true,
      info: {
        Title: `RydeSell Playbook — ${params.report.vehicleTitle}`,
        Author: "RydeSell",
        Subject: "Personalized Car Selling Playbook",
      },
    });

    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const INK = "#0B0C0F";
    const MUTED = "#5C606B";
    const EMBER = "#E85D2A";
    const SURFACE = "#F6F5F2";
    const pageWidth = doc.page.width - 96;

    // Cover Banner
    doc.rect(0, 0, doc.page.width, 195).fill(INK);
    doc
      .fillColor(EMBER)
      .font("Helvetica-Bold")
      .fontSize(10)
      .text("RYDESELL  ·  YOUR CAR SELLING PLAYBOOK", 48, 44, { characterSpacing: 1.8 });

    doc
      .fillColor("#FFFFFF")
      .font("Helvetica-Bold")
      .fontSize(26)
      .text(params.report.vehicleTitle, 48, 68, { width: pageWidth });

    doc
      .fillColor("#C7C9D1")
      .font("Helvetica")
      .fontSize(10.5)
      .text(
        `Personalized Private-Sale Strategy  ·  ${params.countryName}  ·  Order #${params.orderId}`,
        48,
        142,
      );

    doc.moveDown(4.5);
    doc.y = 220;

    // Executive Summary Box
    doc.rect(48, doc.y, pageWidth, 88).fill(SURFACE);
    doc
      .fillColor(EMBER)
      .font("Helvetica-Bold")
      .fontSize(9)
      .text("EXECUTIVE SUMMARY", 62, doc.y + 12, { characterSpacing: 1.2 });
    doc
      .fillColor(INK)
      .font("Helvetica")
      .fontSize(10)
      .text(params.report.executiveSummary, 62, doc.y + 28, {
        width: pageWidth - 28,
        lineGap: 3,
      });

    doc.y += 108;

    const drawSectionHeading = (num: string, title: string) => {
      if (doc.y > doc.page.height - 130) {
        doc.addPage();
      }
      doc
        .fillColor(EMBER)
        .font("Helvetica-Bold")
        .fontSize(9)
        .text(`SECTION ${num}`, 48, doc.y, { characterSpacing: 1.2 });
      doc
        .fillColor(INK)
        .font("Helvetica-Bold")
        .fontSize(14)
        .text(title, 48, doc.y + 2);
      doc
        .moveTo(48, doc.y + 4)
        .lineTo(48 + pageWidth, doc.y + 4)
        .strokeColor("#E2DFD7")
        .lineWidth(1)
        .stroke();
      doc.moveDown(0.7);
    };

    const drawBulletList = (items: string[]) => {
      for (const item of items) {
        if (doc.y > doc.page.height - 80) doc.addPage();
        doc
          .fillColor(INK)
          .font("Helvetica")
          .fontSize(10)
          .text(`•  ${item}`, 56, doc.y, { width: pageWidth - 12, lineGap: 3 });
        doc.moveDown(0.35);
      }
      doc.moveDown(0.5);
    };

    // Section 01: Owner-Reported & Confirmed Vehicle Profile
    drawSectionHeading("01", "Vehicle Profile & Verified Facts");
    for (const fact of params.ownerFacts) {
      if (doc.y > doc.page.height - 80) doc.addPage();
      const tag =
        fact.trustState === "customer_confirmed"
          ? "[Customer-confirmed]"
          : fact.trustState === "ai_observed"
            ? "[AI-observed]"
            : "[Owner-reported]";
      doc
        .fillColor(INK)
        .font("Helvetica-Bold")
        .fontSize(9.5)
        .text(`${fact.fieldLabel}: `, 56, doc.y, { continued: true })
        .font("Helvetica")
        .text(`${fact.extractedValue} `, { continued: true })
        .fillColor(MUTED)
        .fontSize(8.5)
        .text(tag);
      doc.moveDown(0.3);
    }
    doc.moveDown(0.6);

    // Section 02: Sample Headline
    drawSectionHeading("02", "Recommended Listing Headline & Copy Guide");
    doc
      .fillColor(INK)
      .font("Helvetica-Bold")
      .fontSize(11)
      .text(`"${params.report.sampleHeadline}"`, 56, doc.y, {
        width: pageWidth - 12,
        lineGap: 3,
      });
    doc.moveDown(0.6);
    drawBulletList(params.report.listingWritingGuide);

    // Section 03: Preparation Checklist
    drawSectionHeading("03", "Selling Preparation Checklist");
    drawBulletList(params.report.preparationChecklist);

    // Section 04: Photography Recommendations
    drawSectionHeading("04", "Vehicle Photography Recommendations");
    drawBulletList(params.report.photographyRecommendations);

    // Section 05: Buyer Screening Questions
    drawSectionHeading("05", "Buyer Screening Questions");
    drawBulletList(params.report.buyerScreeningQuestions);

    // Section 06: Low-Offer Response Scripts
    drawSectionHeading("06", "Word-for-Word Responses to Low Offers");
    for (const script of params.report.lowOfferScripts) {
      if (doc.y > doc.page.height - 110) doc.addPage();
      doc
        .fillColor(EMBER)
        .font("Helvetica-Bold")
        .fontSize(9.5)
        .text(`Scenario: ${script.scenario}`, 56, doc.y, { width: pageWidth - 12 });
      doc
        .fillColor(INK)
        .font("Helvetica")
        .fontSize(10)
        .text(`"${script.response}"`, 56, doc.y + 2, {
          width: pageWidth - 12,
          lineGap: 3,
        });
      doc.moveDown(0.6);
    }

    // Section 07: Viewing & Test-Drive Checklist
    drawSectionHeading("07", "Viewing & Test-Drive Safety Checklist");
    drawBulletList(params.report.viewingChecklist);

    // Section 08: Negotiation Strategy
    drawSectionHeading("08", "Negotiation Preparation");
    drawBulletList(params.report.negotiationStrategy);

    // Section 09: Sale & Handover Checklist
    drawSectionHeading("09", "Sale & Handover Checklist");
    drawBulletList(params.report.handoverChecklist);

    // Section 10: Next-Step Action Plan
    drawSectionHeading("10", "Personalized Next-Step Selling Plan");
    drawBulletList(params.report.nextStepPlan);

    // Important Disclaimers
    if (doc.y > doc.page.height - 130) doc.addPage();
    doc
      .fillColor(MUTED)
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .text("IMPORTANT DISCLAIMERS", 48, doc.y + 8);
    doc
      .fillColor(MUTED)
      .font("Helvetica")
      .fontSize(8)
      .text(params.report.disclaimer, 48, doc.y + 4, {
        width: pageWidth,
        lineGap: 2.5,
      });

    // Page footers
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      doc
        .fillColor(MUTED)
        .font("Helvetica")
        .fontSize(8)
        .text(
          `RydeSell  ·  Private Car Selling Playbook  ·  Page ${i + 1} of ${range.count}`,
          48,
          doc.page.height - 32,
          { align: "center", width: pageWidth },
        );
    }

    doc.end();
  });

  // Upload PDF directly to private Replit App Storage (never persisted to local container disk)
  const privateDir = storageService.getPrivateObjectDir();
  const objectId = `playbooks/rydsell-playbook-s${params.submissionId}-o${params.orderId}-${crypto.randomUUID()}.pdf`;
  const fullPath = `${privateDir.replace(/\/$/, "")}/${objectId}`;
  const { bucketName, objectName } = parseBucketAndObject(fullPath);

  const bucket = objectStorageClient.bucket(bucketName);
  const file = bucket.file(objectName);
  await file.save(pdfBuffer, {
    contentType: "application/pdf",
    resumable: false,
    metadata: {
      cacheControl: "private, max-age=300",
    },
  });

  const normalizedPath = `/objects/${objectId}`;
  logger.info(
    { submissionId: params.submissionId, orderId: params.orderId, normalizedPath, bytes: pdfBuffer.length },
    "Playbook PDF generated and stored in private App Storage",
  );
  return normalizedPath;
}
