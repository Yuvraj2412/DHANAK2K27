import nodemailer from 'nodemailer';
import {
  FEST_INSTITUTE,
  FEST_LOCATION,
  SOCIAL_LINKS,
} from './festConfig';

const WEBD_HEAD = {
  name: 'Yuvraj Singh Tomar',
  role: 'Web Dev Head, DHANAK 2027',
  phoneDisplay: '+91 92011 72630',
  phoneTel: 'tel:+919201172630',
  whatsappUrl: 'https://wa.me/919201172630',
};

function getSmtpConfig() {
  const user = (
    process.env.SMTP_USER ||
    process.env.DHANAK_EMAIL_USER ||
    process.env.GMAIL_USER ||
    ''
  ).trim();
  const pass = (
    process.env.SMTP_PASS ||
    process.env.DHANAK_EMAIL_PASS ||
    process.env.GMAIL_APP_PASSWORD ||
    ''
  ).trim();
  const host = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 465);
  const fromName = (process.env.SMTP_FROM_NAME || 'DHANAK 2027 · IIST').trim();

  return { user, pass, host, port, fromName };
}

export function isMailerConfigured() {
  const { user, pass } = getSmtpConfig();
  return Boolean(
    user &&
      pass &&
      !user.includes('your-email') &&
      !user.includes('your-dhanak-email') &&
      !pass.includes('your-app-password') &&
      !pass.includes('your-16-char')
  );
}

const DEFAULT_PUBLIC_SITE_URL = 'https://www.dhanakiist.org';
const DEFAULT_ORDER_BANNER_PATH = '/assets/about-story/hero-phoenix.jpg';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolvePublicBaseUrl(siteUrl) {
  const cleaned = String(siteUrl || '').trim().replace(/\/$/, '');
  if (!cleaned || /localhost|127\.0\.0\.1/i.test(cleaned)) {
    return DEFAULT_PUBLIC_SITE_URL;
  }
  return cleaned;
}

export function resolveEmailImageUrl(rawUrl, siteUrl) {
  const publicBase = resolvePublicBaseUrl(siteUrl);
  const cleaned = String(rawUrl || '').trim();
  if (!cleaned) {
    return `${publicBase}${DEFAULT_ORDER_BANNER_PATH}`;
  }
  if (/^https?:\/\//i.test(cleaned)) {
    if (/localhost|127\.0\.0\.1/i.test(cleaned)) {
      try {
        const parsed = new URL(cleaned);
        return `${publicBase}${parsed.pathname}${parsed.search}`;
      } catch {
        return `${publicBase}${DEFAULT_ORDER_BANNER_PATH}`;
      }
    }
    return cleaned;
  }
  const normalizedPath = cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
  return `${publicBase}${normalizedPath}`;
}

function formatInr(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return 'FREE';
  const rounded = Math.round(n * 100) / 100;
  return `₹${Number.isInteger(rounded) ? rounded : rounded.toFixed(2)}`;
}

function buildDhanakSignature({ supportEmail, siteUrl }) {
  const cleanSiteUrl = String(siteUrl || '').trim().replace(/\/$/, '');
  const contactUrl = cleanSiteUrl ? `${cleanSiteUrl}/contact-us` : `${DEFAULT_PUBLIC_SITE_URL}/contact-us`;

  const textLines = [
    'Warm regards,',
    'Team DHANAK 2027',
    `${FEST_INSTITUTE} (IIST)`,
    FEST_LOCATION,
    '',
    '---',
    'Website & Technical Support (Web Dev Head):',
    `${WEBD_HEAD.name} (${WEBD_HEAD.role})`,
    `Phone / WhatsApp: ${WEBD_HEAD.phoneDisplay} (${WEBD_HEAD.whatsappUrl})`,
    ...(supportEmail ? [`Email: ${supportEmail}`] : []),
    ...(contactUrl ? [`Contact Page: ${contactUrl}`] : []),
    '',
    'Follow DHANAK 2027:',
    `Instagram: ${SOCIAL_LINKS.instagram}`,
    `LinkedIn: ${SOCIAL_LINKS.linkedin}`,
    `YouTube: ${SOCIAL_LINKS.youtube}`,
    `X (Twitter): ${SOCIAL_LINKS.twitter}`,
  ];

  const html = `
      <p style="margin:0 0 16px 0;">
        Warm regards,<br />
        <strong>Team DHANAK 2027</strong><br />
        ${escapeHtml(FEST_INSTITUTE)} (IIST)<br />
        <span style="color:#6b7280;font-size:13px;">${escapeHtml(FEST_LOCATION)}</span>
      </p>

      <hr style="border:none;border-top:1px solid #e5e7eb;margin:18px 0;" />

      <p style="margin:0 0 10px 0;font-size:13px;color:#374151;">
        <strong>Website &amp; Technical Support:</strong><br />
        ${escapeHtml(WEBD_HEAD.name)} &mdash; ${escapeHtml(WEBD_HEAD.role)}<br />
        Phone: <a href="${WEBD_HEAD.phoneTel}" style="color:#c2410c;text-decoration:none;">${escapeHtml(WEBD_HEAD.phoneDisplay)}</a>
        &nbsp;|&nbsp;
        <a href="${WEBD_HEAD.whatsappUrl}" target="_blank" rel="noopener noreferrer" style="color:#c2410c;text-decoration:none;">WhatsApp</a>
        ${
          supportEmail
            ? `&nbsp;|&nbsp; <a href="mailto:${escapeHtml(supportEmail)}" style="color:#c2410c;text-decoration:none;">${escapeHtml(supportEmail)}</a>`
            : ''
        }
        ${
          contactUrl
            ? `&nbsp;|&nbsp; <a href="${escapeHtml(contactUrl)}" target="_blank" rel="noopener noreferrer" style="color:#c2410c;text-decoration:none;">Contact Us</a>`
            : ''
        }
      </p>

      <p style="margin:0;font-size:13px;color:#374151;">
        <strong>Connect with DHANAK 2027:</strong>
        <a href="${escapeHtml(SOCIAL_LINKS.instagram)}" target="_blank" rel="noopener noreferrer" style="color:#c2410c;text-decoration:none;">Instagram</a>
        &nbsp;&middot;&nbsp;
        <a href="${escapeHtml(SOCIAL_LINKS.linkedin)}" target="_blank" rel="noopener noreferrer" style="color:#c2410c;text-decoration:none;">LinkedIn</a>
        &nbsp;&middot;&nbsp;
        <a href="${escapeHtml(SOCIAL_LINKS.youtube)}" target="_blank" rel="noopener noreferrer" style="color:#c2410c;text-decoration:none;">YouTube</a>
        &nbsp;&middot;&nbsp;
        <a href="${escapeHtml(SOCIAL_LINKS.twitter)}" target="_blank" rel="noopener noreferrer" style="color:#c2410c;text-decoration:none;">X (Twitter)</a>
      </p>`;

  return { textLines, html };
}

function buildDhanakEmailContent({
  introLines,
  codeLabel,
  otp,
  actionUrl,
  actionText,
  closingNote,
  supportEmail,
  siteUrl,
}) {
  const safeOtp = String(otp || '').trim();
  const sig = buildDhanakSignature({ supportEmail, siteUrl });

  const textParts = [
    'Dear Participant,',
    '',
    ...introLines,
    '',
  ];

  if (safeOtp) {
    textParts.push(`${codeLabel}: ${safeOtp}`, '');
  }

  if (actionUrl) {
    textParts.push(`${actionText || 'Direct link'}: ${actionUrl}`, '');
  }

  textParts.push(closingNote, '', ...sig.textLines);

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1f2937;">
    <div style="max-width:600px;">
      <p style="margin:0 0 12px 0;">Dear Participant,</p>
      ${introLines
        .map(
          (line) =>
            `<p style="margin:0 0 12px 0;">${escapeHtml(line)}</p>`
        )
        .join('')}
      ${
        safeOtp
          ? `<p style="margin:14px 0;padding:10px 14px;background-color:#f9fafb;border-left:3px solid #ea580c;font-size:15px;">
              <strong>${escapeHtml(codeLabel)}:</strong>
              <span style="font-family:'Courier New',Courier,monospace;font-size:18px;font-weight:700;letter-spacing:2px;color:#111827;margin-left:6px;">${escapeHtml(safeOtp)}</span>
            </p>`
          : ''
      }
      ${
        actionUrl
          ? `<p style="margin:0 0 12px 0;">
              ${escapeHtml(actionText || 'Or click here to verify directly')}:
              <a href="${escapeHtml(actionUrl)}" target="_blank" rel="noopener noreferrer" style="color:#c2410c;font-weight:600;">${escapeHtml(actionUrl)}</a>
            </p>`
          : ''
      }
      <p style="margin:0 0 18px 0;color:#4b5563;font-size:13px;">${escapeHtml(closingNote)}</p>
      ${sig.html}
    </div>
  </body>
</html>`;

  return {
    text: textParts.join('\n'),
    html,
  };
}

async function sendRawDhanakMail({ to, subject, text, html }) {
  const { user, pass, host, port, fromName } = getSmtpConfig();
  if (!user || !pass) {
    throw new Error('SMTP credentials are not configured.');
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });

  await transporter.sendMail({
    from: `"${fromName}" <${user}>`,
    to,
    subject,
    text,
    html,
  });
}

async function dispatchDhanakEmail({ to, subject, emailArgs }) {
  const { user } = getSmtpConfig();
  const { text, html } = buildDhanakEmailContent({
    ...emailArgs,
    supportEmail: user,
  });
  await sendRawDhanakMail({ to, subject, text, html });
}

export async function sendDhanakVerificationEmail({ to, otp, verifyUrl, siteUrl }) {
  const safeOtp = String(otp || '').trim();
  const subject = safeOtp
    ? `${safeOtp} — DHANAK 2027 Email Verification Code`
    : 'Verify your email for DHANAK 2027 · IIST';

  await dispatchDhanakEmail({
    to,
    subject,
    emailArgs: {
      introLines: [
        'Greetings from DHANAK 2027 — Ember from Ashes, the Annual Cultural Festival of the Indian Institute of Space Science and Technology (IIST).',
        'Thank you for registering with us. Please enter the verification code below on the sign-in screen to verify your email address and activate your account.',
      ],
      codeLabel: 'Verification Code (OTP)',
      otp: safeOtp,
      actionUrl: verifyUrl,
      actionText: 'Or verify directly via this link',
      closingNote:
        'If you did not create an account for DHANAK 2027, please disregard this email.',
      siteUrl,
    },
  });
}

export async function sendDhanakPasswordResetEmail({ to, otp, siteUrl }) {
  const safeOtp = String(otp || '').trim();
  const subject = safeOtp
    ? `${safeOtp} — DHANAK 2027 Password Reset OTP`
    : 'DHANAK 2027 Password Reset Code';

  await dispatchDhanakEmail({
    to,
    subject,
    emailArgs: {
      introLines: [
        'Greetings from DHANAK 2027 — Ember from Ashes, the Annual Cultural Festival of the Indian Institute of Space Science and Technology (IIST).',
        'We received a request to reset the password for your DHANAK 2027 account. Enter the OTP below along with your new password on the Reset Password page, then sign in again.',
      ],
      codeLabel: 'Password Reset OTP',
      otp: safeOtp,
      closingNote:
        'If you did not request a password reset, you can safely ignore this email — your password will remain unchanged.',
      siteUrl,
    },
  });
}

function buildOrderConfirmationContent({
  participantName,
  passCode,
  bookingUid,
  bookingRef,
  items = [],
  totalAmount = 0,
  isFoodFest = false,
  supportEmail,
  siteUrl,
}) {
  const publicBase = resolvePublicBaseUrl(siteUrl);
  const safeName = String(participantName || '').trim() || 'Participant';
  const safePassCode = String(passCode || '').trim();
  const safeRef = String(bookingRef || bookingUid || '').trim();
  const safeUid = String(bookingUid || '').trim();
  const normalizedItems = (Array.isArray(items) ? items : []).map((item) => ({
    title: String(item?.title || item?.id || 'Dhanak Pass').trim(),
    subtitle: String(item?.subtitle || '').trim(),
    imageUrl: resolveEmailImageUrl(item?.image, publicBase),
    qty: Math.max(1, Number(item?.qty) || 1),
    amount: Number(item?.amount ?? 0) || 0,
    dates: Array.isArray(item?.dates) ? item.dates.filter(Boolean) : [],
  }));

  const itemsSum = Math.round(
    normalizedItems.reduce((sum, i) => sum + i.amount, 0) * 100
  ) / 100;
  const authoritativeTotal =
    Number.isFinite(Number(totalAmount)) && Number(totalAmount) >= 0
      ? Math.round(Number(totalAmount) * 100) / 100
      : itemsSum;
  const discountApplied =
    itemsSum > authoritativeTotal && itemsSum - authoritativeTotal >= 1
      ? Math.round((itemsSum - authoritativeTotal) * 100) / 100
      : 0;

  const destinationUrl = isFoodFest
    ? `${publicBase}/foodfest`
    : `${publicBase}/profile`;
  const destinationLabel = isFoodFest
    ? 'View Your Food Fest Orders'
    : 'View Your Passes & QR Code';

  const heroBannerUrl = resolveEmailImageUrl(DEFAULT_ORDER_BANNER_PATH, publicBase);

  const thanksLead = isFoodFest
    ? 'Thank you for ordering at DHANAK 2027 Food Fest! Your payment has been confirmed — please show your order reference at the stall when collecting your items.'
    : 'Thank you for your purchase with DHANAK 2027 — Ember from Ashes, the Annual Cultural Festival of the Indian Institute of Space Science and Technology (IIST)! Your payment is confirmed and your purchased items are listed below.';

  const closingNote = isFoodFest
    ? 'Please keep this email handy for quick pickup at the Food Fest counter.'
    : 'Your registered passes and entry QR code are now active on your Dhanak Profile. We cannot wait to host you at IIST!';

  const sig = buildDhanakSignature({ supportEmail, siteUrl: publicBase });

  const textParts = [
    `Dear ${safeName},`,
    '',
    thanksLead,
    '',
    ...(safePassCode ? [`Dhanak Pass ID: ${safePassCode}`] : []),
    ...(safeRef ? [`Booking Reference: ${safeRef}`] : []),
    ...(safeUid && safeUid !== safeRef ? [`Booking UID: ${safeUid}`] : []),
    '',
    'Your Purchases:',
    ...normalizedItems.map((i) => {
      const dateSuffix = i.dates.length > 0 ? ` [${i.dates.join(', ')}]` : '';
      return `- ${i.title}${i.qty > 1 ? ` (Qty: ${i.qty})` : ''}${dateSuffix} — ${formatInr(i.amount)}`;
    }),
    '',
    ...(discountApplied > 0 ? [`Combo / Discount Applied: -${formatInr(discountApplied)}`] : []),
    `Total Paid: ${formatInr(authoritativeTotal)}`,
    '',
    `${destinationLabel}: ${destinationUrl}`,
    '',
    closingNote,
    '',
    ...sig.textLines,
  ];

  const itemsHtml = normalizedItems
    .map(
      (item) => `
        <tr>
          <td style="padding:0 0 10px 0;">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #e5e7eb;border-radius:8px;background-color:#f9fafb;border-collapse:separate;">
              <tr>
                <td width="76" valign="top" style="padding:10px 0 10px 10px;">
                  <img src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.title)}" width="64" height="64" style="display:block;width:64px;height:64px;object-fit:cover;border-radius:8px;border:1px solid #e5e7eb;background-color:#1c1917;" />
                </td>
                <td valign="middle" style="padding:10px 12px;">
                  <div style="font-size:15px;font-weight:700;color:#111827;line-height:1.35;">${escapeHtml(item.title)}</div>
                  ${
                    item.subtitle
                      ? `<div style="margin-top:3px;font-size:12px;color:#4b5563;line-height:1.4;">${escapeHtml(item.subtitle)}</div>`
                      : ''
                  }
                  <div style="margin-top:4px;font-size:12px;color:#6b7280;">
                    Qty: ${item.qty}${
                      item.dates.length > 0
                        ? ` &middot; Dates: ${escapeHtml(item.dates.join(', '))}`
                        : ''
                    }
                  </div>
                </td>
                <td align="right" valign="middle" style="padding:10px 12px 10px 0;white-space:nowrap;font-size:15px;font-weight:700;color:#111827;">
                  ${escapeHtml(formatInr(item.amount))}
                </td>
              </tr>
            </table>
          </td>
        </tr>`
    )
    .join('');

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1f2937;background-color:#ffffff;">
    <div style="max-width:600px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 18px 0;border-radius:10px;overflow:hidden;background-color:#0c0a09;border:1px solid #292524;">
        <tr>
          <td style="padding:0;background-color:#0c0a09;">
            <img src="${escapeHtml(heroBannerUrl)}" alt="DHANAK 2027 — Ember from Ashes" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;" />
          </td>
        </tr>
        <tr>
          <td style="padding:14px 18px;border-top:2px solid #ea580c;background-color:#0c0a09;">
            <div style="font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#fb923c;margin:0 0 4px 0;">DHANAK 2027 &middot; EMBER FROM ASHES</div>
            <div style="font-size:20px;font-weight:700;color:#ffffff;margin:0;line-height:1.25;">Thank You for Your Order!</div>
          </td>
        </tr>
      </table>

      <p style="margin:0 0 12px 0;">Dear ${escapeHtml(safeName)},</p>
      <p style="margin:0 0 16px 0;">${escapeHtml(thanksLead)}</p>

      ${
        safePassCode || safeRef
          ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 18px 0;background-color:#fff7ed;border-left:3px solid #ea580c;border-radius:4px;">
              <tr>
                <td style="padding:10px 14px;font-size:13px;color:#374151;">
                  ${
                    safePassCode
                      ? `<div style="margin-bottom:4px;"><strong>Dhanak Pass ID:</strong> <span style="font-family:'Courier New',Courier,monospace;font-size:15px;font-weight:700;color:#c2410c;">${escapeHtml(safePassCode)}</span></div>`
                      : ''
                  }
                  ${
                    safeRef
                      ? `<div><strong>Booking Reference:</strong> <span style="font-family:'Courier New',Courier,monospace;color:#111827;">${escapeHtml(safeRef)}</span></div>`
                      : ''
                  }
                </td>
              </tr>
            </table>`
          : ''
      }

      <p style="margin:0 0 10px 0;font-size:13px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#374151;">
        Order Summary
      </p>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 6px 0;">
        ${itemsHtml}
      </table>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:4px 0 18px 0;border-top:2px solid #e5e7eb;padding-top:10px;">
        ${
          discountApplied > 0
            ? `<tr>
                <td style="padding:4px 0;font-size:13px;color:#4b5563;">Items Subtotal</td>
                <td align="right" style="padding:4px 0;font-size:13px;color:#4b5563;">${escapeHtml(formatInr(itemsSum))}</td>
              </tr>
              <tr>
                <td style="padding:4px 0;font-size:13px;color:#15803d;font-weight:600;">Combo / Discount Applied</td>
                <td align="right" style="padding:4px 0;font-size:13px;color:#15803d;font-weight:600;">-${escapeHtml(formatInr(discountApplied))}</td>
              </tr>`
            : ''
        }
        <tr>
          <td style="padding:8px 0 4px 0;font-size:16px;font-weight:700;color:#111827;">Total Paid</td>
          <td align="right" style="padding:8px 0 4px 0;font-size:18px;font-weight:700;color:#c2410c;">${escapeHtml(formatInr(authoritativeTotal))}</td>
        </tr>
      </table>

      <p style="margin:0 0 18px 0;">
        <a href="${escapeHtml(destinationUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;background-color:#ea580c;color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;border-radius:9999px;">
          ${escapeHtml(destinationLabel)} &rarr;
        </a>
      </p>

      <p style="margin:0 0 18px 0;color:#4b5563;font-size:13px;">${escapeHtml(closingNote)}</p>
      ${sig.html}
    </div>
  </body>
</html>`;

  return {
    text: textParts.join('\n'),
    html,
  };
}

/**
 * Sends a rich order confirmation email with the Dhanak 2027 banner image,
 * itemized purchases + thumbnails, payment summary, and a thank-you note
 * using the configured custom Dhanak SMTP account.
 */
export async function sendDhanakOrderConfirmationEmail({
  to,
  participantName,
  passCode,
  bookingUid,
  bookingRef,
  items = [],
  totalAmount = 0,
  isFoodFest = false,
  siteUrl,
}) {
  const firstTitle = String(items?.[0]?.title || '').trim();
  const extraCount = Math.max(0, (Array.isArray(items) ? items.length : 0) - 1);
  let subject;
  if (isFoodFest) {
    subject = firstTitle
      ? `Food Fest Order Confirmed: ${firstTitle}${extraCount > 0 ? ` + ${extraCount} more` : ''} — DHANAK 2027 · IIST`
      : 'Food Fest Order Confirmed — DHANAK 2027 · IIST';
  } else {
    subject = firstTitle
      ? `Order Confirmed: ${firstTitle}${extraCount > 0 ? ` + ${extraCount} more` : ''} — DHANAK 2027 · IIST`
      : 'Order Confirmed — DHANAK 2027 · IIST';
  }

  const { user } = getSmtpConfig();
  const { text, html } = buildOrderConfirmationContent({
    participantName,
    passCode,
    bookingUid,
    bookingRef,
    items,
    totalAmount,
    isFoodFest,
    supportEmail: user,
    siteUrl,
  });

  await sendRawDhanakMail({ to, subject, text, html });
}

/**
 * Builds the custom DHANAK 2027 email sent to a participant whenever a team
 * leader (or admin) adds them to a team for a group event.
 */
function buildTeamAddedContent({
  memberName,
  memberPassCode,
  leaderName,
  leaderPassCode,
  eventTitle,
  eventDate,
  eventVenue,
  eventImage,
  teamMembers = [],
  supportEmail,
  siteUrl,
}) {
  const safeMemberName = String(memberName || '').trim() || 'Participant';
  const safeMemberCode = String(memberPassCode || '').trim();
  const safeLeaderName = String(leaderName || '').trim() || 'Your Team Leader';
  const safeLeaderCode = String(leaderPassCode || '').trim();
  const safeEventTitle = String(eventTitle || '').trim() || 'Dhanak 2027 Event';
  const safeEventDate = String(eventDate || '').trim();
  const safeEventVenue = String(eventVenue || '').trim();
  const publicBase = resolvePublicBaseUrl(siteUrl);
  const profileUrl = `${publicBase}/profile`;
  const bannerUrl = resolveEmailImageUrl(eventImage || DEFAULT_ORDER_BANNER_PATH, publicBase);

  const sig = buildDhanakSignature({ supportEmail, siteUrl: publicBase });

  const rosterList = Array.isArray(teamMembers) ? teamMembers : [];
  const textRosterLines = rosterList.map((m, idx) => {
    const label = m.name ? `${m.name} (${m.code})` : m.code;
    return `  ${idx + 1}. ${label}${m.isLeader ? ' [Team Leader]' : ''}`;
  });

  const text = [
    `Dear ${safeMemberName},`,
    '',
    `Great news! ${safeLeaderName}${safeLeaderCode ? ` (${safeLeaderCode})` : ''} has added you to their team for ${safeEventTitle} at DHANAK 2027 (IIST).`,
    '',
    `Event: ${safeEventTitle}`,
    ...(safeEventDate ? [`Schedule: ${safeEventDate}`] : []),
    ...(safeEventVenue ? [`Venue: ${safeEventVenue}`] : []),
    ...(safeMemberCode ? [`Your Dhanak Pass ID: ${safeMemberCode}`] : []),
    '',
    ...(textRosterLines.length > 0 ? ['Current Team Roster:', ...textRosterLines, ''] : []),
    `This event is now linked to your DHANAK 2027 profile. View your pass & QR code here: ${profileUrl}`,
    '',
    ...sig.textLines,
  ].join('\n');

  const rosterRowsHtml = rosterList
    .map((m, idx) => {
      const displayName = escapeHtml(m.name || 'Participant');
      const displayCode = escapeHtml(m.code || '');
      const roleBadge = m.isLeader
        ? `<span style="display:inline-block;margin-left:6px;padding:2px 7px;border-radius:9999px;background-color:#ffedd5;color:#c2410c;font-size:10px;font-weight:700;text-transform:uppercase;">Leader</span>`
        : '';
      return `
        <tr>
          <td style="padding:7px 10px;border-bottom:1px solid #f3f4f6;font-size:13px;color:#111827;">
            ${idx + 1}. <strong>${displayName}</strong>${roleBadge}
          </td>
          <td align="right" style="padding:7px 10px;border-bottom:1px solid #f3f4f6;font-family:'Courier New',Courier,monospace;font-size:12px;font-weight:700;color:#c2410c;">
            ${displayCode}
          </td>
        </tr>`;
    })
    .join('');

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:16px;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.6;color:#1f2937;background-color:#ffffff;">
    <div style="max-width:600px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 18px 0;border-radius:10px;overflow:hidden;background-color:#0c0a09;border:1px solid #292524;">
        <tr>
          <td style="padding:0;background-color:#0c0a09;">
            <img src="${escapeHtml(bannerUrl)}" alt="${escapeHtml(safeEventTitle)}" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;" />
          </td>
        </tr>
        <tr>
          <td style="padding:14px 18px;border-top:2px solid #ea580c;background-color:#0c0a09;">
            <div style="font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:#fb923c;margin:0 0 4px 0;">DHANAK 2027 &middot; TEAM REGISTRATION</div>
            <div style="font-size:20px;font-weight:700;color:#ffffff;margin:0;line-height:1.25;">You&apos;ve Been Added to a Team!</div>
          </td>
        </tr>
      </table>

      <p style="margin:0 0 12px 0;">Dear ${escapeHtml(safeMemberName)},</p>
      <p style="margin:0 0 16px 0;">
        <strong>${escapeHtml(safeLeaderName)}</strong>${safeLeaderCode ? ` (<span style="font-family:'Courier New',Courier,monospace;color:#c2410c;font-weight:700;">${escapeHtml(safeLeaderCode)}</span>)` : ''} has added you to their team for <strong>${escapeHtml(safeEventTitle)}</strong> at DHANAK 2027!
      </p>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 18px 0;background-color:#fff7ed;border-left:3px solid #ea580c;border-radius:4px;">
        <tr>
          <td style="padding:12px 14px;font-size:13px;color:#374151;">
            <div style="margin-bottom:4px;"><strong>Event:</strong> ${escapeHtml(safeEventTitle)}</div>
            ${safeEventDate ? `<div style="margin-bottom:4px;"><strong>Schedule:</strong> ${escapeHtml(safeEventDate)}</div>` : ''}
            ${safeEventVenue ? `<div style="margin-bottom:4px;"><strong>Venue:</strong> ${escapeHtml(safeEventVenue)}</div>` : ''}
            ${
              safeMemberCode
                ? `<div><strong>Your Dhanak Pass ID:</strong> <span style="font-family:'Courier New',Courier,monospace;font-size:15px;font-weight:700;color:#c2410c;">${escapeHtml(safeMemberCode)}</span></div>`
                : ''
            }
          </td>
        </tr>
      </table>

      ${
        rosterList.length > 0
          ? `<p style="margin:0 0 8px 0;font-size:12px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#374151;">
              Team Roster (${rosterList.length})
            </p>
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 18px 0;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden;">
              ${rosterRowsHtml}
            </table>`
          : ''
      }

      <p style="margin:0 0 16px 0;font-size:13px;color:#4b5563;">
        This event is already synced to your account—no separate payment is required from you. Present your DHANAK Pass QR from your Profile at check-in.
      </p>

      <p style="margin:0 0 18px 0;">
        <a href="${escapeHtml(profileUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 20px;background-color:#ea580c;color:#ffffff;font-size:13px;font-weight:700;text-decoration:none;border-radius:9999px;">
          View Your Profile &amp; QR Pass &rarr;
        </a>
      </p>

      ${sig.html}
    </div>
  </body>
</html>`;

  return { text, html };
}

/**
 * Sends a custom DHANAK 2027 email notification to a newly added teammate.
 */
export async function sendDhanakTeamAddedEmail({
  to,
  memberName,
  memberPassCode,
  leaderName,
  leaderPassCode,
  eventTitle,
  eventDate,
  eventVenue,
  eventImage,
  teamMembers = [],
  siteUrl,
}) {
  const safeTitle = String(eventTitle || '').trim() || 'Dhanak 2027 Event';
  const subject = `You've Been Added to a Team: ${safeTitle} — DHANAK 2027 · IIST`;
  const { user } = getSmtpConfig();
  const { text, html } = buildTeamAddedContent({
    memberName,
    memberPassCode,
    leaderName,
    leaderPassCode,
    eventTitle: safeTitle,
    eventDate,
    eventVenue,
    eventImage,
    teamMembers,
    supportEmail: user,
    siteUrl,
  });

  await sendRawDhanakMail({ to, subject, text, html });
}
