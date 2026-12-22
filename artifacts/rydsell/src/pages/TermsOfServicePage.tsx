import { Link } from "wouter";
import { usePageMetadata } from "@/lib/pageMetadata";

const sectionClass = "mt-10 scroll-mt-24";
const headingClass = "rydsell-display text-xl font-bold tracking-tight text-[#0B0C0F]";
const paragraphClass = "mt-3 text-sm leading-7 text-[#454852]";

export function TermsOfServicePage() {
  usePageMetadata({
    title: "Terms of Service Draft — RydeSell",
    description: "Draft terms of service for RydeSell, operated by Weinberg Global Inc.",
    url: "https://rydesell.cc/terms",
  });

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-14">
      <div className="overflow-hidden rounded-[28px] border border-[#E85D2A]/30 bg-white shadow-[0_18px_60px_-36px_rgba(11,12,15,0.24)]">
        <div className="border-b border-[#E85D2A]/20 bg-[#E85D2A]/10 px-5 py-4 sm:px-8">
          <p className="text-sm font-bold leading-relaxed text-[#8F3518]">
            Draft for Legal Review — This document is a draft prepared for legal
            review and does not constitute final legal advice.
          </p>
        </div>

        <article className="px-5 py-7 sm:px-10 sm:py-10">
          <div className="mb-9 border-b border-black/[0.08] pb-7">
            <p className="rydsell-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-[#E85D2A]">
              Terms · rydeSell.cc
            </p>
            <h1 className="rydsell-display mt-3 text-3xl font-bold tracking-tight text-[#0B0C0F] sm:text-4xl">
              Terms of Service
            </h1>
            <p className="mt-3 text-sm leading-6 text-[#5C606B]">
              These draft terms cover use of RydeSell, operated by Weinberg
              Global Inc. Questions:{" "}
              <a
                href="mailto:support@rydesell.cc"
                className="font-semibold text-[#E85D2A] underline underline-offset-2"
              >
                support@rydesell.cc
              </a>
              .
            </p>
          </div>

          <section className={sectionClass}>
            <h2 className={headingClass}>1. What RydeSell provides</h2>
            <p className={paragraphClass}>
              RydeSell helps private vehicle owners organize information and
              prepare for a private sale. Depending on the product purchased,
              the service may provide an educational dossier, selling
              recommendations, an AI-generated listing, a private share page,
              or a personalized PDF playbook. RydeSell is not a licensed dealer,
              broker, mechanic, vehicle inspector, or certified appraiser. It
              does not buy, sell, list, negotiate, inspect, or represent a
              vehicle on your behalf.
            </p>
            <p className={paragraphClass}>
              AI-generated content is informational, may contain errors, and
              must be reviewed by you. You are responsible for confirming
              vehicle facts, pricing, legal disclosures, safety information,
              and buyer communications before relying on or publishing them.
              RydeSell does not promise a specific sale price, buyer, or sale
              timeframe.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>2. Accounts and information you provide</h2>
            <p className={paragraphClass}>
              Provide accurate information and keep access to your account
              secure. You confirm that you have the right to submit any vehicle
              details, recordings, photos, and other material you provide. Do
              not upload information that is unlawful, infringing, deceptive,
              or that you are not authorized to share. You remain responsible
              for reviewing AI output and for any claims in a listing you choose
              to publish.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>3. Voice, photos, AI, and share pages</h2>
            <p className={paragraphClass}>
              Voice recordings and vehicle photos are stored privately by
              default. You authorize their processing by RydeSell and its
              service providers, including OpenAI for speech-to-text, photo
              vision analysis, and selling-content generation, to provide the
              service. Publishing a <code>/car/:slug</code> page is optional and
              requires your confirmation. Selected photos in public copies have
              EXIF/GPS metadata stripped; the original uploaded files remain
              private. Anyone with the unlisted page link may view its published
              content. You can request unpublishing by contacting support.
            </p>
            <p className={paragraphClass}>
              Do not treat AI observations as verified mechanical facts,
              professional advice, or a substitute for an independent
              inspection, valuation, or legal review. You must independently
              verify representations before sharing them with buyers.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>4. Pricing, Stripe payments, and refunds</h2>
            <p className={paragraphClass}>
              Product prices are displayed and charged in US dollars (USD).
              When live checkout is enabled, Stripe processes payments;
              RydeSell does not store full card numbers. Taxes, where
              applicable, may be shown at checkout. A
              purchase grants access to the digital deliverables identified
              for that product and does not transfer ownership of RydeSell’s
              software or underlying templates.
            </p>
            <p className={paragraphClass}>
              <strong className="text-[#0B0C0F]">Refunds:</strong> If a digital
              deliverable has been generated or delivered, the purchase is
              generally non-refundable except for a duplicate charge, a
              deliverable that cannot be provided or is materially defective,
              or where applicable law requires a refund. Contact{" "}
              <a
                href="mailto:support@rydesell.cc"
                className="font-semibold text-[#E85D2A] underline underline-offset-2"
              >
                support@rydesell.cc
              </a>{" "}
              within 14 days of purchase, include the order number, and explain
              the issue. We will review the request and, where appropriate,
              correct or regenerate the deliverable or issue a refund.
            </p>
            <p className={paragraphClass}>
              <strong className="text-[#0B0C0F]">Revisions:</strong> A revision
              is included only when the product description at checkout says it
              is included. Submit the request through your dashboard within 14
              days after delivery and describe the specific correction or
              adjustment. Revisions do not cover new services or unlimited
              rewrites. If a listed revision entitlement cannot be honored,
              contact support for a remedy.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>5. Email and service communications</h2>
            <p className={paragraphClass}>
              We may collect your email at the voice email wall or checkout,
              use it for lead tracking where configured, and send account,
              payment, and deliverable messages through Amazon SES where
              configured. Transactional messages are part of the service.
              Optional marketing messages can be unsubscribed from using the
              instructions in the message.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>6. Privacy and deletion</h2>
            <p className={paragraphClass}>
              Our{" "}
              <Link
                href="/privacy"
                className="font-semibold text-[#E85D2A] underline underline-offset-2"
              >
                Privacy Policy
              </Link>{" "}
              describes collection, AI processing, storage, retention, and
              regional privacy choices. You may request an export or permanent
              deletion of your voice recordings, photos, dossier, and account
              data by emailing{" "}
              <a
                href="mailto:support@rydesell.cc"
                className="font-semibold text-[#E85D2A] underline underline-offset-2"
              >
                support@rydesell.cc
              </a>
              . Some payment, security, or legal records may need to be retained
              where required by law.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>7. Acceptable use and availability</h2>
            <p className={paragraphClass}>
              Do not misuse the service, interfere with its security, submit
              unlawful content, impersonate another person, or use it to
              mislead buyers. We may suspend access to address abuse or protect
              users and the service. We may update or discontinue features;
              where a material change affects a paid deliverable, contact
              support for assistance.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>8. Regional rights and cookie choices</h2>
            <p className={paragraphClass}>
              Applicable consumer and privacy rights vary by location. Users
              in the United States may have state rights to access, correct,
              delete, or opt out of targeted advertising. UK users have rights
              under UK GDPR and PECR, including control over non-essential
              cookies. Canadian users may have access, correction, and consent
              rights under PIPEDA. Australian users may have access,
              correction, and complaint rights under the Privacy Act 1988 and
              Australian Privacy Principles. You can decline optional
              analytics and advertising tracking or revisit your choice using
              Cookie Settings.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>9. Contact and legal review</h2>
            <p className={paragraphClass}>
              RydeSell is operated by Weinberg Global Inc. Contact{" "}
              <a
                href="mailto:support@rydesell.cc"
                className="font-semibold text-[#E85D2A] underline underline-offset-2"
              >
                support@rydesell.cc
              </a>{" "}
              for service, payment, revision, refund, or privacy questions.
              These terms are a draft and should be reviewed by qualified
              counsel before being treated as final or relied on as legal
              advice.
            </p>
          </section>

          <div className="mt-12 border-t border-black/[0.08] pt-6 text-xs text-[#5C606B]">
            <Link href="/" className="font-semibold text-[#E85D2A] hover:underline">
              Return to RydeSell
            </Link>
          </div>
        </article>
      </div>
    </main>
  );
}
