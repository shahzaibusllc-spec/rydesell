import { Link } from "wouter";
import { usePageMetadata } from "@/lib/pageMetadata";

const sectionClass = "mt-10 scroll-mt-24";
const headingClass = "rydsell-display text-xl font-bold tracking-tight text-[#0B0C0F]";
const paragraphClass = "mt-3 text-sm leading-7 text-[#454852]";

export function PrivacyPolicyPage() {
  usePageMetadata({
    title: "Privacy Policy Draft — RydeSell",
    description: "Draft privacy policy for RydeSell, operated by Weinberg Global Inc.",
    url: "https://rydesell.cc/privacy",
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
              Privacy · rydeSell.cc
            </p>
            <h1 className="rydsell-display mt-3 text-3xl font-bold tracking-tight text-[#0B0C0F] sm:text-4xl">
              Privacy Policy
            </h1>
            <p className="mt-3 text-sm leading-6 text-[#5C606B]">
              This draft explains how Weinberg Global Inc. handles information
              when you use RydeSell. Contact{" "}
              <a
                href="mailto:support@rydesell.cc"
                className="font-semibold text-[#E85D2A] underline underline-offset-2"
              >
                support@rydesell.cc
              </a>{" "}
              with privacy requests or questions.
            </p>
          </div>

          <section className={sectionClass}>
            <h2 className={headingClass}>1. Information we collect</h2>
            <p className={paragraphClass}>
              We collect information you submit to create and use a private-sale
              dossier: your email address (including at the voice email wall and
              checkout), vehicle details, written notes, voice recordings,
              vehicle photographs, and information you choose to include in a
              buyer inquiry. We also receive account, order, support, and
              service-use information. Stripe processes payment details when
              live Stripe checkout is enabled; RydeSell does not store full
              payment card numbers.
            </p>
            <p className={paragraphClass}>
              If lead tracking is configured, we may send an email address,
              country, vehicle summary, source, and funnel stage to our lead
              tracking destination. Transactional and deliverable emails may be
              sent through Amazon Simple Email Service (Amazon SES), when
              configured.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>2. Voice, photos, and public sharing</h2>
            <p className={paragraphClass}>
              Voice recordings and vehicle photographs are stored privately by
              default and are used to prepare your dossier and related
              deliverables. They are not made public merely because you upload
              them. If you choose to publish an unlisted <code>/car/:slug</code>{" "}
              share page, only the photos you select for that page are published.
              RydeSell strips EXIF and GPS metadata from those published copies;
              your original uploads remain private.
            </p>
            <p className={paragraphClass}>
              Anyone with an unlisted share-page link may be able to view its
              public listing details and selected photos. You can ask us to
              unpublish a page or remove content by contacting support.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>3. AI processing and service providers</h2>
            <p className={paragraphClass}>
              RydeSell uses OpenAI services for speech-to-text transcription,
              photo vision analysis, and generation of vehicle summaries,
              selling recommendations, listing content, and playbooks. We also
              use service providers for private file storage, account
              authentication, payments, email delivery, hosting, and optional
              analytics or advertising measurement. These providers process
              information as needed to provide their services and under their
              own terms and privacy practices.
            </p>
            <p className={paragraphClass}>
              AI output can be incomplete or inaccurate and must be reviewed by
              you. RydeSell is an educational private-sale preparation tool. It
              is not a licensed dealer, broker, mechanic, vehicle inspector, or
              certified appraiser, and it does not guarantee a vehicle’s
              condition, value, sale price, or time to sell.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>4. Storage, retention, and your requests</h2>
            <p className={paragraphClass}>
              Voice clips, photos, and generated files are held in private
              object storage unless you choose to publish selected photo copies
              on a share page. Audio uploads are assigned a 30-day retention
              date. The automated purge schedule for expired audio should be
              confirmed before this draft is finalized. Other dossier and account
              information is retained while needed to provide the service,
              support your account, resolve disputes, and meet legal or
              accounting obligations. Published copies are retained until
              unpublished, removed, or deleted under an approved request.
            </p>
            <p className={paragraphClass}>
              To request an export or permanent deletion of your voice
              recordings, photos, dossier, and account data, email{" "}
              <a
                href="mailto:support@rydesell.cc"
                className="font-semibold text-[#E85D2A] underline underline-offset-2"
              >
                support@rydesell.cc
              </a>{" "}
              from your account email and describe what you want. We may verify
              your identity, explain any records we must retain, and confirm
              when processing is complete. A deletion request does not
              automatically erase records that must be kept for payments,
              security, fraud prevention, or legal compliance.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>5. Payments and communications</h2>
            <p className={paragraphClass}>
              Prices are shown in US dollars (USD). When live checkout is
              enabled, Stripe processes checkout and payment information;
              RydeSell receives order and payment status details but does not
              store full card numbers. We use your email for account access,
              lead tracking where configured, order
              updates, and transactional or deliverable messages. Marketing
              messages, if offered, will include an unsubscribe option.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>6. Cookies, analytics, and choices</h2>
            <p className={paragraphClass}>
              Essential storage supports account sessions and remembers your
              cookie choice. If Meta Pixel, TikTok Pixel, or Google Analytics
              (GA4) is configured, those optional tools may collect device,
              browser, page, and campaign interaction data. Visitors whose
              region requires consent will not receive those optional tracking
              scripts until they accept. You can accept, decline, or reopen{" "}
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(new Event("rydesell:open-cookie-settings"))
                }
                className="font-semibold text-[#E85D2A] underline underline-offset-2"
              >
                Cookie Settings
              </button>{" "}
              at any time. Declining optional tracking does not block core
              service features.
            </p>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>7. Regional privacy information</h2>
            <div className="mt-5 space-y-6">
              <div>
                <h3 className="text-sm font-bold text-[#0B0C0F]">United States</h3>
                <p className={paragraphClass}>
                  Depending on your state, you may have rights to know, access,
                  correct, delete, or obtain a copy of personal information, and
                  to opt out of certain targeted advertising, sale, or sharing.
                  We do not knowingly sell personal information for money. Use
                  Cookie Settings to decline optional tracking and contact
                  support to submit a privacy request. We will not discriminate
                  against you for exercising applicable rights.
                </p>
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#0B0C0F]">
                  United Kingdom — UK GDPR and PECR
                </h3>
                <p className={paragraphClass}>
                  You may have rights to access, rectify, erase, restrict, or
                  object to processing, and to data portability or complaint to
                  the Information Commissioner’s Office (ICO), subject to
                  applicable conditions. Optional analytics and advertising
                  cookies or similar technologies require your consent where
                  UK GDPR and PECR require it. You may withdraw consent through
                  Cookie Settings without affecting prior lawful processing.
                </p>
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#0B0C0F]">Canada — PIPEDA</h3>
                <p className={paragraphClass}>
                  Subject to applicable law, you may request access to and
                  correction of personal information and withdraw consent to
                  certain uses. We identify purposes, limit collection to what
                  is reasonably needed, and use safeguards appropriate to the
                  information. You may decline optional analytics and
                  advertising cookies through Cookie Settings and raise
                  concerns with our privacy contact or the Office of the
                  Privacy Commissioner of Canada.
                </p>
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#0B0C0F]">
                  Australia — Privacy Act 1988 and Australian Privacy Principles
                </h3>
                <p className={paragraphClass}>
                  You may request access to or correction of personal
                  information and may complain about how it is handled. We
                  describe our collection and use, take reasonable steps to
                  protect information, and handle cross-border disclosures
                  subject to applicable requirements. You can decline optional
                  analytics and advertising cookies through Cookie Settings
                  and may contact the Office of the Australian Information
                  Commissioner if a complaint is unresolved.
                </p>
              </div>
            </div>
          </section>

          <section className={sectionClass}>
            <h2 className={headingClass}>8. Contact and updates</h2>
            <p className={paragraphClass}>
              RydeSell is operated by Weinberg Global Inc. Privacy requests,
              export requests, and questions can be sent to{" "}
              <a
                href="mailto:support@rydesell.cc"
                className="font-semibold text-[#E85D2A] underline underline-offset-2"
              >
                support@rydesell.cc
              </a>
              . We may update this policy as the service changes. This draft
              should be reviewed by qualified counsel before being treated as
              final.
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
