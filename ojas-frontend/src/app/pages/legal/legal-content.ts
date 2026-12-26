import {
  BUSINESS_NAME,
  FSSAI_LICENCE_NUMBER,
  INSTAGRAM_HANDLE,
  INSTAGRAM_URL,
  REGISTERED_ADDRESS,
  RETURN_WINDOW_DAYS,
  SUPPORT_EMAIL,
  SUPPORT_HOURS,
  SUPPORT_PHONE,
} from '../../constants/business';
import { MAX_CASH_ON_DELIVERY_TOTAL } from '../../constants/pricing';

/**
 * Content for the four policy pages Ojas is legally and commercially required to publish.
 *
 * These exist for two audiences at once: customers, and the payment gateway's compliance review -
 * Cashfree will not whitelist a domain for live payments unless Contact, Terms, and Refunds and
 * Cancellations are all reachable on it. Everything written here must therefore match what the
 * software actually does; a policy that promises something the code does not honour is worse than
 * no policy at all. Where a rule is stated below there is a corresponding enforcement in the API
 * (see OrderCancellationService, OrdersController.RejectReductions and the wallet ledger).
 */

export interface LegalSection {
  heading: string;
  /** Rendered as ordinary prose paragraphs, in order, before any bullets. */
  paragraphs?: string[];
  bullets?: string[];
  /** A closing paragraph rendered *after* the bullets - for a caveat that only makes sense once
   * the reader has seen the list it qualifies. */
  footnote?: string;
}

export interface LegalDocument {
  slug: string;
  /** Browser tab / page heading. */
  title: string;
  /** One or two sentences under the heading, before the numbered sections. */
  intro: string;
  sections: LegalSection[];
}

/** Shown on every policy page. Bump this whenever the substance of a policy changes - not for
 * typo fixes, since a moved date implies to a returning customer that the terms changed. */
export const POLICY_LAST_UPDATED = '26 December 2026';

/** The licence sentence, in the one shape that is true whether or not the number is on file.
 * A policy page must never imply we hold a licence number we cannot show. */
const FSSAI_SENTENCE = FSSAI_LICENCE_NUMBER
  ? `${BUSINESS_NAME} is a licensed food business under FSSAI, licence number ` +
    `${FSSAI_LICENCE_NUMBER}, covering the manufacture and packing of every product sold on ` +
    'this site.'
  : `${BUSINESS_NAME} is a licensed food business under FSSAI, covering the manufacture and ` +
    'packing of every product sold on this site. The licence number is printed on each pack.';

const contact: LegalDocument = {
  slug: 'contact',
  title: 'Contact Us',
  intro:
    `Ojas is a brand owned and operated by ${BUSINESS_NAME}. If you have a question about an ` +
    'order, a product, a refund or anything else, a real person will answer you.',
  sections: [
    {
      heading: 'Reach us directly',
      bullets: [
        `Phone: ${SUPPORT_PHONE}`,
        `Email: ${SUPPORT_EMAIL}`,
        `Instagram: @${INSTAGRAM_HANDLE} (${INSTAGRAM_URL})`,
        `Hours: ${SUPPORT_HOURS}`,
      ],
    },
    {
      heading: 'Registered business address',
      paragraphs: [`${BUSINESS_NAME}`, REGISTERED_ADDRESS],
    },
    {
      heading: 'About the business',
      paragraphs: [
        FSSAI_SENTENCE,
        'When you place an order on this site, ' +
          `${BUSINESS_NAME} is the business you are buying from and the business accountable to you.`,
      ],
    },
    {
      heading: 'Questions about a specific order',
      paragraphs: [
        'The fastest route is to open My Orders while signed in — every order there shows its ' +
          'current status, what was paid, and what has been refunded, if anything. If something ' +
          'still looks wrong, call or email us with the order number and we will sort it out.',
      ],
    },
  ],
};

const terms: LegalDocument = {
  slug: 'terms',
  title: 'Terms and Conditions',
  intro:
    `These terms govern your use of this website and any order you place on it. The site is ` +
    `operated by ${BUSINESS_NAME} ("we", "us"), Pune, Maharashtra, India. By placing an order you ` +
    'accept these terms.',
  sections: [
    {
      heading: '1. Who we are',
      paragraphs: [
        `Ojas is a brand owned and operated by ${BUSINESS_NAME}, whose registered address is ` +
          `${REGISTERED_ADDRESS}.`,
        FSSAI_SENTENCE,
      ],
    },
    {
      heading: '2. Your account',
      paragraphs: [
        'You need an account to place an order. You must give a mobile number you control, which ' +
          'we verify with a one-time code, and an email address we can reach you on. You are ' +
          'responsible for keeping your password confidential and for activity under your account.',
        'Please keep your delivery address and contact details accurate — we use them to deliver ' +
          'your order and to reach you if there is a problem with it.',
      ],
    },
    {
      heading: '3. Products, pricing and availability',
      paragraphs: [
        'All prices are in Indian Rupees and include applicable taxes unless stated otherwise on ' +
          'the product page. Prices and offers can change at any time, but the price that applies ' +
          'to your order is the price shown when you place it.',
        'Product images are illustrative. Because our products are milled and packed in batches, ' +
          'minor variation in colour, texture and appearance between batches is normal and is not ' +
          'a defect.',
        'We may limit or decline an order where stock has run out or where an item was listed at ' +
          'a clearly incorrect price. If we do, and you have already paid, you get a full refund.',
      ],
    },
    {
      heading: '4. Orders and payment',
      paragraphs: [
        'Orders can be paid for online, or on delivery by UPI or cash. Pay on delivery is ' +
          `available on orders up to ₹${MAX_CASH_ON_DELIVERY_TOTAL.toLocaleString('en-IN')}, for ` +
          'an account with a verified mobile number, one open order at a time. Wallet credit can ' +
          'only be used on orders paid online. Online payments are processed by Cashfree ' +
          'Payments; we never see or store your full card details.',
        'An order paid online is confirmed only once payment has been confirmed by the payment ' +
          'gateway. If a payment fails or is abandoned, nothing is charged, the items stay in your ' +
          'cart, and the order does not stand. A pay-on-delivery order is confirmed when it is ' +
          'placed, and the full amount is due to the delivery partner when it arrives.',
      ],
    },
    {
      heading: '5. Changing an order',
      paragraphs: [
        'You can add items to an order any time before it is packed. Where that raises the total, ' +
          'the difference is collected online before the change takes effect — until that payment ' +
          'is confirmed, your order stays exactly as it was.',
        'Items cannot be removed from a placed order. If you no longer want what you ordered, ' +
          'cancel the order instead and place a fresh one.',
      ],
    },
    {
      heading: '6. Delivery',
      paragraphs: [
        'We deliver within our serviceable pincodes in and around Pune. The pincode on your ' +
          'delivery address decides both whether we can deliver and what the delivery charge is; ' +
          'both are shown to you before you pay.',
        'Estimated delivery is 1–2 days from the time the order is placed. That is an estimate ' +
          'made in good faith, not a guarantee — weather, traffic and supply can delay it, and we ' +
          'will tell you if it does.',
        'Please check your order when it arrives. If anything is damaged, short, wrong or simply ' +
          `not up to standard, you have ${RETURN_WINDOW_DAYS} days from delivery to return the ` +
          'pack to us in its original packaging — see our Refunds and Cancellations policy.',
      ],
    },
    {
      heading: '7. Cancellations, returns and refunds',
      paragraphs: [
        'Cancellations, returns and refunds are covered in full by our Refunds and Cancellations ' +
          'policy, which forms part of these terms.',
        'In short: you can cancel any time before your order is packed, and you can return an ' +
          `unopened pack, in its original packaging, within ${RETURN_WINDOW_DAYS} days of ` +
          'delivery. We collect returns free of charge and refund to your Ojas wallet or to your ' +
          'original payment method, as you prefer.',
      ],
    },
    {
      heading: '8. Ojas wallet',
      paragraphs: [
        'Refunds may be credited to an Ojas wallet held against your account. Wallet credit can be ' +
          'spent only on this site. It cannot be transferred to another person and cannot be ' +
          'withdrawn to a bank account or converted to cash. Wallet credit does not expire.',
        'If you want money back outside the wallet, use the refund-to-original-payment-method ' +
          'option described in the Refunds and Cancellations policy.',
      ],
    },
    {
      heading: '9. Acceptable use',
      paragraphs: [
        'Please do not attempt to interfere with the site, access other customers’ data, ' +
          'automate ordering, or use the site for anything unlawful. We may suspend an account we ' +
          'reasonably believe is being used this way.',
      ],
    },
    {
      heading: '10. Our responsibility to you',
      paragraphs: [
        'We take the quality and safety of our food seriously and we stand behind it. Nothing in ' +
          'these terms limits any right you have under the Consumer Protection Act, 2019 or the ' +
          'Food Safety and Standards Act, 2006, or excludes liability for death or personal injury ' +
          'caused by our negligence.',
        'Beyond that, our liability in connection with an order is limited to the amount you paid ' +
          'for it.',
      ],
    },
    {
      heading: '11. Governing law',
      paragraphs: [
        'These terms are governed by the laws of India, and the courts at Pune, Maharashtra have ' +
          'jurisdiction over any dispute arising from them.',
      ],
    },
    {
      heading: '12. Changes to these terms',
      paragraphs: [
        'We may update these terms from time to time. The version published here when you place ' +
          'an order is the version that applies to that order.',
      ],
    },
    {
      heading: '13. Contact',
      paragraphs: [
        `Questions about these terms: ${SUPPORT_EMAIL}, or ${SUPPORT_PHONE}, Monday to Saturday, ` +
          '9:00am – 7:00pm IST.',
      ],
    },
  ],
};

const refunds: LegalDocument = {
  slug: 'refunds',
  title: 'Refunds and Cancellations',
  intro:
    'You can cancel an order any time before we pack it, and you can send an unopened pack back ' +
    `within ${RETURN_WINDOW_DAYS} days of delivery. Here is exactly how both work, and where ` +
    'your money goes.',
  sections: [
    {
      heading: 'Cancelling an order',
      paragraphs: [
        'You can cancel any time before your order has been packed. Open My Orders, choose the ' +
          'order, and select Cancel. There is no cancellation fee.',
        'Once an order has been packed and handed to delivery it can no longer be cancelled. If ' +
          'something is wrong with the order when it arrives, raise a return from My Orders once ' +
          'it has been delivered.',
      ],
    },
    {
      heading: `Returning a pack within ${RETURN_WINDOW_DAYS} days`,
      paragraphs: [
        `If something is wrong with what we sent you — it is damaged, it is not what you ` +
          `ordered, the date is too close, or it is simply not up to standard — you have ` +
          `${RETURN_WINDOW_DAYS} days from the day your order is delivered to return it to us. ` +
          'Because we sell food, a returned pack has to come back in its original packaging, ' +
          'unopened and with the seal intact.',
        'A return is for something being wrong with the order. We are not able to take food back ' +
          'simply because it is no longer wanted — please cancel before your order is packed if ' +
          'you change your mind, which you can do at any time and at no cost.',
        'To start a return, open My Orders, choose the delivered order and select Return items. ' +
          'Pick what is going back and tell us why; you will see what you get back before you ' +
          'confirm. If you would rather not do it on the site, call or email us with your order ' +
          'number instead.',
        'We arrange a pickup from your delivery address at no charge to you — you do not have to ' +
          'bring anything to us or pay any courier. Once the pack is back with us and checked, ' +
          'the refund is released.',
      ],
      bullets: [
        `The window is ${RETURN_WINDOW_DAYS} days from delivery, not from the day you ordered.`,
        'The pack must be unopened and its seal unbroken, in the packaging it arrived in.',
        'We collect it from you free of charge.',
        'Once the pack is back with us and checked, the refund goes to your Ojas wallet or to ' +
          'your original payment method, exactly as set out below — it is your choice.',
      ],
      footnote:
        'An opened pack cannot be taken back, because we cannot resell food that has been out of ' +
        'our sight with its seal broken. If an opened pack is genuinely not up to standard, ' +
        'please call us anyway — that is a quality problem rather than a return, and we will put ' +
        'it right.',
    },
    {
      heading: 'Where your refund goes',
      paragraphs: [
        'A cancelled order is refunded in full, including any delivery charge you paid on it. ' +
          'Where only some of the order comes back — a pack returned within the ' +
          `${RETURN_WINDOW_DAYS}-day window, say — we refund what you paid for those items; the ` +
          'delivery charge stands, because the delivery was made. Where the refund goes depends ' +
          'on how you paid:',
      ],
      bullets: [
        'Anything paid from your Ojas wallet always returns to your Ojas wallet, immediately.',
        'Anything paid by card, UPI or net banking can be refunded either to your Ojas wallet, ' +
          'which is immediate, or back to the original payment method.',
        'Anything paid on delivery goes back the way you paid it: if you paid the delivery ' +
          'partner by UPI, we send the refund to the UPI ID you give us; if you paid in cash, we ' +
          'hand the cash back when we collect the pack. Either way you can choose your Ojas wallet ' +
          'instead.',
        'A discount applied by the payment provider at checkout is not money we received, so it ' +
          'cannot be refunded as wallet credit. Only what was actually charged is refunded.',
      ],
    },
    {
      heading: 'How long a refund takes',
      paragraphs: [
        'Refunds to your Ojas wallet are credited immediately and are visible in your wallet ' +
          'history straight away.',
        'Refunds to the original payment method are approved by us and then processed through ' +
          'Cashfree Payments. Once we release it, your bank or card issuer typically takes 5–7 ' +
          'working days to show the money in your account. That last part is outside our control.',
        'A UPI refund for an order paid on delivery is sent once the pack is back with us and ' +
          'checked, normally the same day, and we show its UPI reference on the order. A cash ' +
          'refund is handed to you at the pickup itself.',
        'Every refund we make is recorded against the order, so you can always see on the order ' +
          'itself what was returned and where it went.',
      ],
    },
    {
      heading: 'Adding to an order',
      paragraphs: [
        'You can add items to an order before it is packed, and you pay only the difference. ' +
          'Items cannot be removed from a placed order — if you no longer want it, cancel the ' +
          'whole order and place a fresh one.',
      ],
    },
    {
      heading: 'Failed or abandoned payments',
      paragraphs: [
        'If a payment fails, or you leave the payment page without finishing, nothing is charged ' +
          'and the order does not stand. Your items stay in your cart so you can try again.',
        'If a payment reaches us after its order has already been cancelled — which can happen ' +
          'with a slow bank transfer — we credit it to your Ojas wallet rather than keeping it.',
      ],
    },
    {
      heading: 'Something still not right?',
      paragraphs: [
        `Call ${SUPPORT_PHONE} or email ${SUPPORT_EMAIL}, Monday to Saturday, 9:00am – 7:00pm ` +
          'IST, with your order number. If we have got something wrong, we will put it right.',
      ],
    },
  ],
};

const privacy: LegalDocument = {
  slug: 'privacy',
  title: 'Privacy Policy',
  intro:
    `This policy explains what personal information ${BUSINESS_NAME} collects when you use this ` +
    'site, why we collect it, and who else sees it. We collect as little as we can, and we do not ' +
    'sell it to anyone.',
  sections: [
    {
      heading: 'What we collect',
      bullets: [
        'Your name, mobile number and email address, so we can identify your account and reach ' +
          'you about your order.',
        'Your delivery address, including the pincode and the map location you choose, so we can ' +
          'work out whether we deliver to you, what the delivery charge is, and how to find you.',
        'Your order history, payments and wallet movements, so you and we can both see what was ' +
          'bought, paid and refunded.',
        'Basic technical information your browser sends — such as your IP address — which is used ' +
          'for security and fraud prevention.',
        'Which pages of the shop are visited, the site a visitor came from, and their country, ' +
          'browser and type of device. We use this only as totals, to see what people look for ' +
          'and where they give up. It is not linked to your name, account or orders.',
      ],
      footnote:
        'We never see or store your full card number, CVV or UPI PIN. Those go directly to our ' +
        'payment provider and never reach our servers.',
    },
    {
      heading: 'Why we collect it',
      paragraphs: [
        'To take and deliver your orders, to take payment and issue refunds, to verify that the ' +
          'mobile number and email on an account really belong to the person using it, to answer ' +
          'you when you contact support, to protect the site from fraud and abuse, and to meet our ' +
          'obligations as a licensed food business.',
        'We do not use your information for advertising and we do not sell or rent it to anyone.',
      ],
    },
    {
      heading: 'Who else sees it',
      paragraphs: [
        'We share the minimum necessary with the service providers that make the site work:',
      ],
      bullets: [
        'Cashfree Payments — processes your payments and refunds.',
        'MSG91 — sends the one-time code that verifies your mobile number.',
        'Resend — sends transactional email such as verification and password reset.',
        'Cloudflare — provides the security check that protects our sign-in and sign-up forms.',
        'MongoDB Atlas, Render and Vercel — host the site and its database. Vercel also counts ' +
          'page visits for us.',
        'Our own delivery staff — see your name, address and phone number in order to deliver.',
      ],
      footnote:
        'We may also disclose information where the law requires it, or to protect our rights, ' +
        'our customers or the public.',
    },
    {
      heading: 'Cookies and your session',
      paragraphs: [
        'We use cookies that are strictly necessary to run the site: they keep you signed in and ' +
          'protect forms against cross-site request forgery. We do not use advertising or ' +
          'third-party tracking cookies. Counting page visits uses no cookie.',
        'Clearing these cookies will sign you out but will not otherwise affect your account.',
      ],
    },
    {
      heading: 'How long we keep it',
      paragraphs: [
        'We keep your account and order records for as long as your account is open, and after ' +
          'that for as long as we are required to for tax, accounting and food-safety purposes.',
        'You can ask us to close your account and delete your personal information at any time. ' +
          'Where we are legally required to retain a record of a completed sale, we keep only that ' +
          'record and remove the rest.',
      ],
    },
    {
      heading: 'Your rights',
      paragraphs: [
        'You can ask us for a copy of the personal information we hold about you, ask us to ' +
          'correct it if it is wrong, or ask us to delete it. Much of it you can see and correct ' +
          'yourself from your profile and your orders at any time.',
        `To make any of these requests, email ${SUPPORT_EMAIL} from the address on your account.`,
      ],
    },
    {
      heading: 'Keeping it safe',
      paragraphs: [
        'Traffic to and from this site is encrypted. Passwords are stored hashed, never in plain ' +
          'text. Access to customer data is limited to the people who need it to run the shop.',
        'No system is perfectly secure, but if a breach ever affected your personal information we ' +
          'would tell you.',
      ],
    },
    {
      heading: "Children's privacy",
      paragraphs: [
        'This site is not intended for children under 18, and we do not knowingly collect their ' +
          'personal information.',
      ],
    },
    {
      heading: 'Changes and contact',
      paragraphs: [
        'If we change this policy we will update the date at the top of this page.',
        `Questions about privacy: ${SUPPORT_EMAIL}, or write to ${BUSINESS_NAME}, ` +
          `${REGISTERED_ADDRESS}.`,
      ],
    },
  ],
};

/** Keyed by the `slug` on each route's data, so one component renders all four pages. */
export const LEGAL_DOCUMENTS: Record<string, LegalDocument> = {
  contact: contact,
  terms: terms,
  refunds: refunds,
  privacy: privacy,
};
