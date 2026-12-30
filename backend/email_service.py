import json
import urllib.request
import urllib.error
import time
import html
import os
import smtplib
import ssl
from email.message import EmailMessage
try:
    import httpx
except ImportError:
    httpx = None


def is_brevo_configured() -> bool:
    return bool(os.environ.get("BREVO_API_KEY", "").strip())


def is_email_configured() -> bool:
    if os.environ.get("RESEND_API_KEY", "").strip():
        return True
    if is_brevo_configured():
        return True
    return bool(os.environ.get("SMTP_USER", "").strip() and os.environ.get("SMTP_PASS", "").strip())


def mask_email(email: str) -> str:
    e = (email or "").strip()
    if "@" not in e:
        return e
    local, dom = e.split("@", 1)
    if len(local) <= 4:
        return local[0] + "***@" + dom
    return local[:3] + "***" + local[-2:] + "@" + dom


def build_otp_email(to_email: str, full_name: str, roll_no: str, otp_code: str) -> tuple[str, str, str]:
    called_name = extract_second_name(full_name) if (full_name or "").strip() else (roll_no or "Student")
    safe_name = html.escape(called_name)
    safe_roll = html.escape(roll_no or "")
    safe_otp = html.escape(str(otp_code))
    subject = f"Pi Rank Verification Code: {otp_code}"

    plain = (
        f"Hello {called_name}" + (f" ({roll_no})" if roll_no else "") + ",\n\n"
        f"Your One-Time Verification Code (OTP) for Pi Rank is: {otp_code}\n\n"
        "This code expires in 10 minutes. Do not share it with anyone.\n"
        "If you did not request this, you can safely ignore this email.\n\n"
        "Regards,\n"
        "Pi Rank · https://pirank.online\n"
    )

    roll_line = f" ({safe_roll})" if safe_roll else ""
    inner = f"""
      <p style="margin:0 0 14px;color:#0f172a;font-size:15px;">Hello <strong>{safe_name}</strong>{roll_line},</p>
      <p style="margin:0 0 16px;color:#334155;font-size:15px;line-height:1.6;">
        Use the One-Time Verification Code (OTP) below to verify your email and set your password on <strong>Pi Rank</strong>:
      </p>
      <div style="margin:22px 0;padding:18px 20px;border-radius:14px;background:#f1f5f9;border:1px solid #cbd5e1;text-align:center;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:8px;color:#0f172a;">{safe_otp}</span>
      </div>
      <p style="margin:0;color:#64748b;font-size:12.5px;line-height:1.5;">
        This code expires in <strong>10 minutes</strong>. Never share it with anyone. If you didn&rsquo;t request this, you can safely ignore this email.
      </p>
    """
    html_body = _build_pirank_email(
        to_email=to_email,
        eyebrow="Verification Code",
        title="Your Pi Rank OTP.",
        body_text=f"Hi {safe_name}{roll_line}, use this 6-digit code to verify your email and continue on Pi Rank.",
        code_value=str(otp_code),
        note_text="Expires in 10 minutes. Never share this code with anyone.",
    )
    return subject, plain, html_body

def send_otp_email(to_email: str, full_name: str, roll_no: str, otp_code: str) -> None:
    subject, plain, html_body = build_otp_email(to_email, full_name, roll_no, otp_code)

    resend_key = os.environ.get("RESEND_API_KEY", "").strip()
    if resend_key:
        from_addr = os.environ.get("RESEND_FROM", "Pi Rank <onboarding@resend.dev>").strip()
        resp = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
            json={"from": from_addr, "to": [to_email], "subject": subject, "text": plain, "html": html_body},
            timeout=15.0,
        )
        if resp.status_code >= 400:
            detail = resp.text
            try:
                err_msg = (resp.json() or {}).get("message") or detail
            except Exception:
                err_msg = detail
            if is_brevo_configured():
                ok, berr = send_via_brevo(to_email, subject, plain, html_body, to_name=full_name, tags=["otp"])
                if ok:
                    return
            if resp.status_code == 403 and "verify a domain" in err_msg.lower():
                raise RuntimeError(
                    f"Resend sender ({from_addr}) is in testing mode: {err_msg} "
                    "Verify a sending domain at https://resend.com/domains and set RESEND_FROM in Vercel."
                )
            raise RuntimeError(f"Email API error ({resp.status_code}): {err_msg}")
        return

    if is_brevo_configured():
        ok, berr = send_via_brevo(to_email, subject, plain, html_body, to_name=full_name, tags=["otp"])
        if ok:
            return
        raise RuntimeError(f"Brevo OTP error: {berr}")

    smtp_user = os.environ.get("SMTP_USER", "").strip()
    smtp_pass = os.environ.get("SMTP_PASS", "").strip()
    if smtp_user and smtp_pass:
        smtp_host = os.environ.get("SMTP_HOST", "smtp.office365.com").strip()
        smtp_port = int(os.environ.get("SMTP_PORT", "587"))
        smtp_from = os.environ.get("SMTP_FROM", f"PyPractice <{smtp_user}>").strip()

        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = smtp_from
        msg["To"] = to_email
        msg.set_content(plain)
        msg.add_alternative(html_body, subtype="html")

        ctx = ssl.create_default_context()
        if smtp_port == 465:
            with smtplib.SMTP_SSL(smtp_host, smtp_port, context=ctx, timeout=15) as srv:
                srv.login(smtp_user, smtp_pass)
                srv.send_message(msg)
        else:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=15) as srv:
                srv.ehlo()
                srv.starttls(context=ctx)
                srv.ehlo()
                srv.login(smtp_user, smtp_pass)
                srv.send_message(msg)
        return

    raise RuntimeError(
        "Outlook OTP email delivery is not configured on the server yet. "
        "Please configure SMTP_HOST / SMTP_USER / SMTP_PASS (or RESEND_API_KEY) in Vercel environment variables."
    )




def send_via_brevo(
    to_email: str,
    subject: str,
    plain: str,
    html_body: str,
    to_name: str = "",
    tags: list | None = None,
    headers: dict | None = None,
) -> tuple[bool, str]:
    api_key = os.environ.get("BREVO_API_KEY", "").strip()
    if not api_key:
        if os.environ.get("RESEND_API_KEY", "").strip():
            return send_via_resend(to_email, subject, plain, html_body, headers=headers)
        return False, "BREVO_API_KEY is not configured"
    sender_email = os.environ.get("BREVO_SENDER_EMAIL", "noreply@pirank.online").strip()
    sender_name = os.environ.get("BREVO_SENDER_NAME", "Pi Rank").strip()
    payload = {
        "sender": {"name": sender_name, "email": sender_email},
        "to": [{"email": to_email, "name": (extract_second_name(to_name) if (to_name or "").strip() else to_email.split("@")[0])[:80]}],
        "subject": subject,
        "htmlContent": html_body,
        "textContent": plain,
    }
    if tags:
        payload["tags"] = tags
    if headers:
        payload["headers"] = headers
    req = urllib.request.Request(
        "https://api.brevo.com/v3/smtp/email",
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={
            "api-key": api_key,
            "accept": "application/json",
            "content-type": "application/json",
            "user-agent": "PiRank-Mailer/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            if resp.status < 400:
                return True, ""
            return False, f"Brevo HTTP {resp.status}"
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="ignore")[:200]
        berr = f"Brevo HTTP {e.code}: {detail}"
        if os.environ.get("RESEND_API_KEY", "").strip():
            rok, rerr = send_via_resend(to_email, subject, plain, html_body, headers=headers)
            if rok:
                return True, ""
            return False, f"{berr} | Resend fallback failed: {rerr}"
        return False, berr
    except Exception as e:
        berr = str(e)
        if os.environ.get("RESEND_API_KEY", "").strip():
            rok, rerr = send_via_resend(to_email, subject, plain, html_body, headers=headers)
            if rok:
                return True, ""
            return False, f"{berr} | Resend fallback failed: {rerr}"
        return False, berr


def send_via_resend(to_email: str, subject: str, plain: str, html_body: str, headers: dict | None = None) -> tuple[bool, str]:
    resend_key = os.environ.get("RESEND_API_KEY", "").strip()
    if not resend_key:
        return False, "RESEND_API_KEY is not configured"
    from_addr = os.environ.get("RESEND_FROM", "Pi Rank <onboarding@resend.dev>").strip()
    payload = {"from": from_addr, "to": [to_email], "subject": subject, "text": plain, "html": html_body}
    if headers:
        payload["headers"] = headers
    try:
        resp = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
            json=payload,
            timeout=10.0,
        )
        if resp.status_code < 400:
            return True, ""
        return False, f"Resend HTTP {resp.status_code}: {resp.text[:160]}"
    except Exception as e:
        return False, str(e)


def _is_outlook_email(to_email: str) -> bool:
    em_low = (to_email or "").strip().lower()
    return em_low.endswith(("@mbu.asia", "@outlook.com", "@outlook.in", "@hotmail.com", "@live.com", "@msn.com"))


def _send_email_raw(
    to_email: str,
    subject: str,
    plain: str,
    html_body: str,
    to_name: str = "",
    tags: list | None = None,
    headers: dict | None = None,
) -> tuple[bool, str]:
    last_err = ""
    resend_key = os.environ.get("RESEND_API_KEY", "").strip()
    if resend_key:
        from_addr = os.environ.get("RESEND_FROM", "Pi Rank <onboarding@resend.dev>").strip()
        payload = {"from": from_addr, "to": [to_email], "subject": subject, "text": plain, "html": html_body}
        if headers:
            payload["headers"] = headers
        try:
            resp = httpx.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
                json=payload,
                timeout=8.0,
            )
            if resp.status_code < 400:
                return True, ""
            last_err = f"Resend HTTP {resp.status_code}: {resp.text[:160]}"
        except Exception as e:
            last_err = str(e)
    if is_brevo_configured():
        ok, berr = send_via_brevo(
            to_email, subject, plain, html_body, to_name=to_name, tags=tags, headers=headers
        )
        if ok:
            return True, ""
        return False, berr or last_err
    return False, last_err or "No email provider configured"


def _build_pirank_email(
    to_email: str,
    eyebrow: str,
    title: str,
    body_text: str,
    cta_text: str = "",
    cta_url: str = "",
    code_value: str = "",
    note_text: str = "",
    warning_text: str = "",
) -> str:
    """Unified zero-image email builder:
    - Gmail / Apple Mail / non-Outlook: full-bleed SF Pro gradient (#070b17 -> #0d1b3e -> #1d4ed8 -> #38bdf8)
    - Outlook / Microsoft 365 (@mbu.asia, @outlook.*, etc.): crisp white SF Pro Text minimal layout
    """
    safe_eyebrow = html.escape((eyebrow or "").strip())
    safe_title = html.escape((title or "").strip())
    safe_note = html.escape((note_text or "").strip())
    safe_warn = html.escape((warning_text or "").strip())
    safe_code = html.escape((code_value or "").strip())
    safe_cta = html.escape((cta_text or "").strip())
    safe_url = html.escape((cta_url or "").strip(), quote=True)

    if _is_outlook_email(to_email):
        warn_html = (
            f'<p style="margin:0 0 18px;padding:12px 14px;border-left:3px solid #dc2626;background-color:#fef2f2;color:#991b1b;font-size:13.5px;line-height:1.55;">{safe_warn}</p>'
            if safe_warn else ""
        )
        code_html = (
            f'<p style="margin:0 0 22px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#0f172a;">{safe_code}</p>'
            if safe_code else ""
        )
        cta_html = (
            f'<p style="margin:0 0 26px;"><a href="{safe_url}" style="display:inline-block;padding:12px 26px;border-radius:999px;background-color:#0f172a;color:#ffffff;font-size:14.5px;font-weight:600;text-decoration:none;">{safe_cta}</a></p>'
            if safe_cta and safe_url else ""
        )
        note_html = (
            f'<p style="margin:0 0 24px;font-size:13px;line-height:1.55;color:#64748b;">{safe_note}</p>'
            if safe_note else ""
        )
        return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{safe_title}</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display','Segoe UI',Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#ffffff;">
    <tr>
      <td align="left" style="padding:40px 28px;max-width:520px;">
        <div style="font-size:28px;line-height:1;font-weight:800;letter-spacing:-0.05em;color:#0f172a;margin:0 0 22px;">P <span style="font-size:15px;font-weight:600;color:#2563eb;letter-spacing:-0.01em;vertical-align:3px;">Pi Rank</span></div>
        <h1 style="margin:0 0 14px;font-size:25px;line-height:1.2;font-weight:700;letter-spacing:-0.03em;color:#0f172a;">{safe_title}</h1>
        {warn_html}
        <p style="margin:0 0 22px;font-size:15.5px;line-height:1.65;color:#334155;">{body_text}</p>
        {code_html}
        {cta_html}
        {note_html}
        <p style="margin:0;font-size:14px;line-height:1.6;color:#475569;">
          Regards,<br>
          <strong style="color:#0f172a;">Pi Rank</strong><br>
          <a href="https://pirank.online" style="color:#2563eb;text-decoration:none;font-size:13px;">pirank.online</a>
        </p>
      </td>
    </tr>
  </table>
</body>
</html>"""

    # Gmail / Apple Mail / others: full-bleed Apple SF Pro gradient (zero images)
    eyebrow_html = (
        f'<div style="font-size:11px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:#bae6fd;margin:0 0 12px;">{safe_eyebrow}</div>'
        if safe_eyebrow else ""
    )
    warn_html = (
        f'<p style="margin:0 0 22px;font-size:14px;line-height:1.55;font-weight:500;color:#fecaca;">{safe_warn}</p>'
        if safe_warn else ""
    )
    code_html = (
        f'<div style="margin:0 0 28px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:40px;font-weight:700;letter-spacing:10px;color:#ffffff;padding-left:10px;">{safe_code}</div>'
        if safe_code else ""
    )
    cta_html = (
        f'<div style="margin:0 0 36px;"><a href="{safe_url}" style="display:inline-block;padding:15px 38px;border-radius:999px;background-color:#ffffff;color:#0a1228;font-size:15.5px;font-weight:600;letter-spacing:-0.015em;text-decoration:none;">{safe_cta}</a></div>'
        if safe_cta and safe_url else ""
    )
    note_html = (
        f'<p style="margin:0 0 34px;font-size:13px;line-height:1.55;color:#dbeafe;">{safe_note}</p>'
        if safe_note else ""
    )
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>{safe_title}</title>
</head>
<body style="margin:0;padding:0;background-color:#0d1b3e;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text','Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:#0d1b3e;background:linear-gradient(165deg,#070b17 0%,#0d1b3e 36%,#1d4ed8 72%,#38bdf8 100%);">
    <tr>
      <td align="center" valign="middle" style="padding:0;background-color:#0d1b3e;background:linear-gradient(165deg,#070b17 0%,#0d1b3e 36%,#1d4ed8 72%,#38bdf8 100%);">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:440px;margin:0 auto;">
          <tr>
            <td align="center" style="padding:64px 32px 60px;">
              <div style="font-size:60px;line-height:1;font-weight:800;letter-spacing:-0.06em;color:#ffffff;margin:0 auto 24px;">P</div>
              {eyebrow_html}
              <h1 style="margin:0 0 18px;font-size:34px;line-height:1.1;font-weight:700;letter-spacing:-0.04em;color:#ffffff;">{safe_title}</h1>
              {warn_html}
              <p style="margin:0 0 30px;font-size:16.5px;line-height:1.58;font-weight:400;letter-spacing:-0.015em;color:#e2e8f0;">{body_text}</p>
              {code_html}
              {cta_html}
              {note_html}
              <div style="font-size:14px;line-height:1.6;font-weight:400;letter-spacing:-0.01em;color:#e2e8f0;">
                Regards,<br>
                <strong style="font-weight:600;color:#ffffff;">Pi Rank</strong>
                <div style="margin-top:6px;font-size:12.5px;">
                  <a href="https://pirank.online" style="color:#e0f2fe;text-decoration:none;">pirank.online</a>
                </div>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""


def _email_shell(eyebrow: str, title: str, inner_html: str) -> str:
    return f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','SF Pro Display','Helvetica Neue',Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;color:#1d1d1f;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f5f5f7;padding:44px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border-radius:18px;border:1px solid #e5e5ea;overflow:hidden;">
          <tr>
            <td align="center" style="padding:34px 40px 22px 40px;border-bottom:1px solid #f0f0f3;">
              <div style="font-size:34px;line-height:1;font-weight:800;letter-spacing:-0.05em;color:#0f172a;margin-bottom:8px;">P</div>
              <div style="font-size:17px;font-weight:700;letter-spacing:-0.02em;color:#1d1d1f;">Pi Rank</div>
              <div style="font-size:11px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:#86868b;margin-top:4px;">{html.escape(eyebrow)}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:34px 40px 36px 40px;">
              <h1 style="margin:0 0 16px 0;font-size:24px;line-height:1.25;font-weight:700;letter-spacing:-0.03em;color:#1d1d1f;text-align:left;">{html.escape(title)}</h1>
              {inner_html}
            </td>
          </tr>
          <tr>
            <td align="center" style="padding:20px 40px 26px 40px;background-color:#fbfbfd;border-top:1px solid #f0f0f3;">
              <p style="margin:0;font-size:12px;line-height:1.6;color:#6e6e73;">
                Regards, <strong style="color:#0f172a;">Pi Rank</strong> &middot;
                <a href="https://pirank.online" style="color:#2563eb;text-decoration:none;">pirank.online</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""


def send_google_2fa_email(to_email: str, full_name: str, otp_code: str) -> tuple[bool, str]:
    called_name = extract_second_name(full_name) if (full_name or "").strip() else "Learner"
    safe_name = html.escape(called_name)
    safe_code = html.escape(str(otp_code))
    subject = f"{safe_code} is your Pi Rank verification code"
    plain = (
        f"Dear {called_name},\n\n"
        f"Your Pi Rank two-factor verification code is: {otp_code}\n\n"
        f"This code expires in 5 minutes. If you did not attempt to sign in, you may safely disregard this message.\n\n"
        f"Warm regards,\nPi Rank Security (https://pirank.online)"
    )
    inner = f"""
      <p style="margin:0 0 22px 0;font-size:15px;line-height:1.7;color:#424245;">
        Dear {safe_name}, please enter the 6-digit verification code below to complete your sign-in to Pi Rank.
      </p>
      <div style="background-color:#f5f5f7;border:1px solid #e5e5ea;border-radius:12px;padding:22px 16px;text-align:center;margin:0 0 22px 0;">
        <div style="font-size:11px;font-weight:600;letter-spacing:0.1em;text-transform:uppercase;color:#86868b;margin-bottom:8px;">Verification Code</div>
        <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:10px;color:#1d1d1f;padding-left:10px;">{safe_code}</div>
      </div>
      <p style="margin:0 0 10px 0;font-size:13.5px;line-height:1.65;color:#6e6e73;">
        This code will expire in <strong style="color:#1d1d1f;">5 minutes</strong>. For your security, please do not share this code with anyone.
      </p>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#86868b;">
        If you did not initiate this request, no further action is required.
      </p>
    """
    html_body = _build_pirank_email(
        to_email=to_email,
        eyebrow="Security Verification",
        title="Verify your sign-in.",
        body_text=f"Hi {safe_name}, enter this 6-digit code to complete your sign-in to Pi Rank.",
        code_value=str(otp_code),
        note_text="Expires in 5 minutes. If you did not try to sign in, you can safely ignore this email.",
    )
    return _send_email_raw(to_email, subject, plain, html_body)


def send_welcome_email(to_email: str, full_name: str, college: str = "", course: str = "", year: str = "") -> tuple[bool, str]:
    raw_called = extract_second_name(full_name) if (full_name or "").strip() else ""
    is_generic = not raw_called or raw_called.lower() in ("student", "coder", "learner", "user")
    first_name = raw_called if not is_generic else "there"
    safe_first = html.escape(first_name)
    em_low = (to_email or "").strip().lower()
    is_outlook = em_low.endswith(("@mbu.asia", "@outlook.com", "@outlook.in", "@hotmail.com", "@live.com", "@msn.com"))
    subject = "Welcome to Pi Rank" if is_generic else f"Welcome to Pi Rank, {first_name}"
    plain = (
        f"Hi {first_name},\n\n"
        "Welcome to Pi Rank. Practice Python right in your browser, chat with friends, and see where you rank.\n\n"
        "Open Pi Rank: https://pirank.online/problems\n\n"
        "Regards,\n"
        "Pi Rank\n"
        "https://pirank.online\n"
    )
    if is_outlook:
        # Clean, zero-image, text-first minimal welcome email for Outlook / Microsoft 365
        html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Welcome to Pi Rank</title>
</head>
<body style="margin:0;padding:0;background-color:#ffffff;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text','Segoe UI',Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#ffffff;">
    <tr>
      <td align="left" style="padding:40px 28px;max-width:520px;">
        <div style="font-size:28px;line-height:1;font-weight:800;letter-spacing:-0.05em;color:#0f172a;margin:0 0 24px;">P <span style="font-size:15px;font-weight:600;color:#2563eb;letter-spacing:-0.01em;vertical-align:3px;">Pi Rank</span></div>
        <h1 style="margin:0 0 16px;font-size:26px;line-height:1.2;font-weight:700;letter-spacing:-0.03em;color:#0f172a;">{"Welcome to Pi Rank." if is_generic else f"Welcome to Pi Rank, {safe_first}."}</h1>
        <p style="margin:0 0 20px;font-size:15.5px;line-height:1.65;color:#334155;">
          Glad you're here. Your Python workspace is ready — practice right in your browser, chat with friends, and see where you rank.
        </p>
        <p style="margin:0 0 28px;font-size:14px;color:#475569;">
          230+ Problems &nbsp;&middot;&nbsp; Browser IDE &nbsp;&middot;&nbsp; Free
        </p>
        <p style="margin:0 0 32px;">
          <a href="https://pirank.online/problems" style="display:inline-block;padding:12px 26px;border-radius:999px;background-color:#0f172a;color:#ffffff;font-size:14.5px;font-weight:600;text-decoration:none;">Open Pi Rank</a>
        </p>
        <p style="margin:0;font-size:14.5px;line-height:1.6;color:#475569;">
          Regards,<br>
          <strong style="color:#0f172a;">Pi Rank</strong><br>
          <a href="https://pirank.online" style="color:#2563eb;text-decoration:none;font-size:13px;">pirank.online</a>
        </p>
      </td>
    </tr>
  </table>
</body>
</html>"""
    else:
        # Full-bleed gradient Apple SF Pro welcome email for Gmail & Apple Mail (zero images)
        html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>Welcome to Pi Rank</title>
</head>
<body style="margin:0;padding:0;background-color:#0d1b3e;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display','SF Pro Text','Helvetica Neue',Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background-color:#0d1b3e;background:linear-gradient(165deg,#070b17 0%,#0d1b3e 36%,#1d4ed8 72%,#38bdf8 100%);">
    <tr>
      <td align="center" valign="middle" style="padding:0;background-color:#0d1b3e;background:linear-gradient(165deg,#070b17 0%,#0d1b3e 36%,#1d4ed8 72%,#38bdf8 100%);">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:440px;margin:0 auto;">
          <tr>
            <td align="center" style="padding:68px 32px 64px;">
              <div style="font-size:62px;line-height:1;font-weight:800;letter-spacing:-0.06em;color:#ffffff;margin:0 auto 28px;">P</div>
              <h1 style="margin:0 0 20px;font-size:36px;line-height:1.08;font-weight:700;letter-spacing:-0.04em;color:#ffffff;">
                Welcome to Pi Rank.
              </h1>
              <p style="margin:0 0 34px;font-size:16.5px;line-height:1.58;font-weight:400;letter-spacing:-0.015em;color:#e2e8f0;">
                Hi {safe_first}, glad you're here. Practice Python right in your browser, chat with friends, and see where you rank.
              </p>
              <div style="margin:0 0 42px;font-size:13.5px;font-weight:500;letter-spacing:-0.01em;color:#e0f2fe;">
                230+ Problems &nbsp;&middot;&nbsp; Browser IDE &nbsp;&middot;&nbsp; Free
              </div>
              <div style="margin:0 0 52px;">
                <a href="https://pirank.online/problems" style="display:inline-block;padding:15px 38px;border-radius:999px;background-color:#ffffff;color:#0a1228;font-size:15.5px;font-weight:600;letter-spacing:-0.015em;text-decoration:none;">
                  Open Pi Rank
                </a>
              </div>
              <div style="font-size:14px;line-height:1.6;font-weight:400;letter-spacing:-0.01em;color:#e2e8f0;">
                Regards,<br>
                <strong style="font-weight:600;color:#ffffff;">Pi Rank</strong>
                <div style="margin-top:6px;font-size:12.5px;">
                  <a href="https://pirank.online" style="color:#e0f2fe;text-decoration:none;">pirank.online</a>
                </div>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""
    return _send_email_raw(to_email, subject, plain, html_body)



def send_google_linked_email(to_email: str, full_name: str, roll_no: str) -> tuple[bool, str]:
    called_name = extract_second_name(full_name) if (full_name or "").strip() else "Student"
    safe_name = html.escape(called_name)
    safe_roll = html.escape((roll_no or "").strip())
    safe_email = html.escape((to_email or "").strip())
    ts_utc = time.strftime("%B %d, %Y at %H:%M UTC", time.gmtime())
    subject = "Your Google email is now connected to Pi Rank"
    plain = (
        f"Hi {called_name},\n\n"
        f"Your Google email ({to_email}) has been successfully connected to your Pi Rank account ({roll_no}) on {ts_utc}.\n\n"
        f"You can now sign in with one click using Continue with Google — all of your points, coding streaks, solved problems, and mock exams remain synced.\n\n"
        f"Manage or disconnect this email anytime at: https://pirank.online/profile\n\n"
        f"If you did not authorize this connection, sign in to Pi Rank immediately and disconnect this email.\n\n"
        f"— Pi Rank Security (https://pirank.online)"
    )
    inner = f"""
      <p style="margin:0 0 20px 0;font-size:15px;line-height:1.65;color:#424245;">
        Hi {safe_name}, your Google account has been connected to your Pi Rank student profile. You can now sign in seamlessly using <strong style="color:#1d1d1f;">Continue with Google</strong> while keeping all your progress intact.
      </p>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f5f5f7;border:1px solid #e5e5ea;border-radius:14px;margin:0 0 22px 0;">
        <tr>
          <td style="padding:14px 18px;border-bottom:1px solid #e5e5ea;font-size:13px;color:#6e6e73;width:38%;">Pi Rank Account</td>
          <td style="padding:14px 18px;border-bottom:1px solid #e5e5ea;font-size:13.5px;font-weight:600;color:#1d1d1f;">{safe_roll}</td>
        </tr>
        <tr>
          <td style="padding:14px 18px;border-bottom:1px solid #e5e5ea;font-size:13px;color:#6e6e73;">Connected Email</td>
          <td style="padding:14px 18px;border-bottom:1px solid #e5e5ea;font-size:13.5px;font-weight:600;color:#1d1d1f;">{safe_email}</td>
        </tr>
        <tr>
          <td style="padding:14px 18px;font-size:13px;color:#6e6e73;">Connected On</td>
          <td style="padding:14px 18px;font-size:13.5px;color:#1d1d1f;">{ts_utc}</td>
        </tr>
      </table>
      <div style="margin:0 0 20px 0;">
        <a href="https://pirank.online/profile" style="display:inline-block;background-color:#1d1d1f;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:11px 22px;border-radius:999px;">Manage Connected Account</a>
      </div>
      <p style="margin:0;font-size:12.5px;line-height:1.6;color:#86868b;">
        <strong>Security Notice:</strong> If you did not connect this Google email, sign in to Pi Rank immediately, disconnect it under Profile &amp; Settings, and update your password.
      </p>
    """
    return _send_email_raw(to_email, subject, plain, _email_shell("Account Security", "Google email connected.", inner))


def send_badge_congrats_email(
    to_email: str,
    full_name: str,
    badge_name: str,
    badge_tagline: str,
    total_points: int = 0,
    rank_badge: str = "Starter",
) -> tuple[bool, str]:
    first_name = extract_second_name(full_name) if (full_name or "").strip() else "Learner"
    safe_first = html.escape(first_name)
    safe_badge = html.escape((badge_name or "Achievement").strip())
    safe_tag = html.escape((badge_tagline or "Milestone unlocked on Pi Rank.").strip())
    safe_rank = html.escape((rank_badge or "Starter").strip())
    subject = f"Congratulations, {first_name} — You earned the {badge_name} badge on Pi Rank"
    plain = (
        f"Dear {first_name},\n\n"
        f"Congratulations! You have earned a new badge on Pi Rank:\n"
        f"- Badge: {badge_name}\n"
        f"- Milestone: {badge_tagline}\n"
        f"- Total Points: {total_points} pts ({rank_badge})\n\n"
        f"View your achievements: https://pirank.online/results\n"
        f"Check the leaderboard: https://pirank.online/leaderboard\n\n"
        f"Warm regards,\nThe Pi Rank Team (https://pirank.online)"
    )
    inner = f"""
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.72;color:#424245;">
        Dear {safe_first},
      </p>
      <p style="margin:0 0 22px 0;font-size:15px;line-height:1.72;color:#424245;">
        Your consistency and problem-solving discipline have paid off. You have officially unlocked a new distinction on <strong style="color:#1d1d1f;">Pi Rank</strong>.
      </p>
      <div style="background-color:#f5f5f7;border:1px solid #e5e5ea;border-radius:16px;padding:26px 22px;text-align:center;margin:0 0 24px 0;">
        <div style="display:inline-block;background-color:#1d1d1f;color:#ffffff;font-size:11px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;padding:5px 14px;border-radius:999px;margin-bottom:12px;">Badge Unlocked</div>
        <div style="font-size:24px;font-weight:700;letter-spacing:-0.025em;color:#1d1d1f;margin-bottom:6px;">{safe_badge}</div>
        <div style="font-size:13.5px;color:#6e6e73;line-height:1.55;">{safe_tag}</div>
      </div>
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid #ececf0;border-bottom:1px solid #ececf0;margin:0 0 26px 0;">
        <tr>
          <td style="padding:13px 0;font-size:13px;color:#6e6e73;">Total Score</td>
          <td align="right" style="padding:13px 0;font-size:14px;font-weight:600;color:#1d1d1f;">{int(total_points)} pts</td>
        </tr>
        <tr>
          <td style="padding:13px 0;border-top:1px solid #f2f2f5;font-size:13px;color:#6e6e73;">Current Standing</td>
          <td align="right" style="padding:13px 0;border-top:1px solid #f2f2f5;font-size:14px;font-weight:600;color:#1d1d1f;">{safe_rank}</td>
        </tr>
      </table>
      <div style="margin:0 0 26px 0;">
        <a href="https://pirank.online/results" style="display:inline-block;background-color:#1d1d1f;color:#ffffff;text-decoration:none;font-size:14px;font-weight:600;padding:12px 24px;border-radius:999px;">View Achievements &rarr;</a>
        &nbsp;&nbsp;
        <a href="https://pirank.online/leaderboard" style="display:inline-block;color:#0071e3;text-decoration:none;font-size:14px;font-weight:500;padding:12px 6px;">View Leaderboard</a>
      </div>
      <p style="margin:0;font-size:14px;line-height:1.68;color:#6e6e73;">
        Keep building,<br>
        <strong style="color:#1d1d1f;">The Pi Rank Team</strong>
      </p>
    """
    return _send_email_raw(to_email, subject, plain, _email_shell("Achievement Unlocked", f"Congratulations, {first_name}.", inner))


def _make_unsub_meta(to_email: str) -> tuple[str, dict | None]:
    """Generate signed one-click unsubscribe URL + RFC 8058 headers for reminder/campaign emails."""
    em = (to_email or "").strip().lower()
    if not em or "@" not in em:
        return "", None
    try:
        tok = make_newsletter_token(em, "unsub")
        url = f"https://pirank.online/api/newsletter/unsubscribe?token={tok}"
        hdrs = {
            "List-Unsubscribe": f"<{url}>",
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        }
        return url, hdrs
    except Exception:
        return "", None


def build_streak_motivation_email(
    full_name: str,
    roll_no: str = "",
    branch: str = "",
    year: str = "",
    rank: int | None = None,
    total_points: int = 0,
    solved_count: int = 0,
    unsubscribe_url: str = "",
) -> tuple[str, str, str]:
    first_name = extract_second_name(full_name)
    safe_first = html.escape(first_name)
    safe_roll = html.escape((roll_no or "").strip())

    if rank and rank > 0:
        subject = f"{first_name}, don't skip today — protect Rank #{rank} on Pi Rank"
        headline = f"Don't break your streak, {first_name}."
    else:
        subject = f"{first_name}, don't skip today's Python coding session on Pi Rank"
        headline = f"Keep your coding streak alive, {first_name}."

    plain_lines = [
        f"Hi {first_name},",
        "",
        "Quick daily reminder from Pi Rank — don't skip today's coding activity!",
    ]
    if rank and rank > 0:
        plain_lines.append(f"Your live stats: Rank #{rank} | {total_points} pts | {solved_count} problems solved")
    plain_lines.extend([
        "",
        "Solve just 1 Python problem today to keep your daily streak going and stay ahead on the leaderboard:",
        "https://pirank.online/login",
        "",
        "Keep coding,",
        "Team Pi Rank",
        "https://pirank.online",
        "",
        (f"Unsubscribe in one click: {unsubscribe_url}" if unsubscribe_url else "To pause daily streak notifications, reply with 'Unsubscribe'."),
    ])
    plain = "\n".join(plain_lines) + "\n"

    stats_block = ""
    if rank and rank > 0:
        stats_block = f"""
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px 0;background-color:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;">
        <tr>
          <td align="center" width="33%" style="padding:14px 8px;border-right:1px solid #e2e8f0;">
            <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;">Leaderboard</div>
            <div style="font-size:20px;font-weight:700;color:#0f172a;margin-top:3px;">#{rank}</div>
          </td>
          <td align="center" width="34%" style="padding:14px 8px;border-right:1px solid #e2e8f0;">
            <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;">Total Score</div>
            <div style="font-size:20px;font-weight:700;color:#0284c7;margin-top:3px;">{total_points} pts</div>
          </td>
          <td align="center" width="33%" style="padding:14px 8px;">
            <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#64748b;">Solved</div>
            <div style="font-size:20px;font-weight:700;color:#059669;margin-top:3px;">{solved_count}</div>
          </td>
        </tr>
      </table>"""

    inner = f"""
      <p style="margin:0 0 14px 0;font-size:15.5px;line-height:1.65;color:#1d1d1f;">
        Hi <strong>{safe_first}</strong>,
      </p>
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.68;color:#424245;">
        This is your daily Pi Rank nudge — <strong>don't skip today's coding activity</strong>. Even 10–15 minutes and one solved Python problem keeps your streak active, sharpens your problem-solving speed, and defends your spot on the leaderboard.
      </p>

      {stats_block}

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px 0;background-color:#0f172a;border-radius:12px;overflow:hidden;">
        <tr>
          <td style="padding:15px 20px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:13px;line-height:1.7;color:#e2e8f0;">
            <div style="color:#64748b;font-size:11px;margin-bottom:4px;"># streak_guard.py</div>
            <div><span style="color:#c586c0;">if</span> <span style="color:#9cdcfe;">today_solved</span> == <span style="color:#b5cea8;">0</span>:</div>
            <div style="padding-left:18px;"><span style="color:#dcdcaa;">practice_now</span>(<span style="color:#ce9178;">"https://pirank.online/problems"</span>)</div>
          </td>
        </tr>
      </table>

      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px 0;">
        <tr>
          <td style="border-radius:10px;background-color:#0071e3;">
            <a href="https://pirank.online/login" style="display:inline-block;padding:13px 26px;font-size:14.5px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
              Continue My Daily Streak &rarr;
            </a>
          </td>
          <td width="12"></td>
          <td>
            <a href="https://pirank.online/leaderboard" style="display:inline-block;padding:12px 18px;font-size:14px;font-weight:600;color:#0071e3;text-decoration:none;border:1px solid #cbd5e1;border-radius:10px;">
              View Leaderboard
            </a>
          </td>
        </tr>
      </table>

      <p style="margin:0;font-size:14px;line-height:1.65;color:#424245;">
        See you on the leaderboard,<br>
        <strong style="color:#1d1d1f;">Team Pi Rank</strong>
      </p>
      <p style="margin:18px 0 0 0;font-size:11.5px;line-height:1.5;color:#94a3b8;">
        You're receiving this daily reminder because you are an active learner on Pi Rank ({safe_roll or 'pirank.online'}). {(f'<a href="{html.escape(unsubscribe_url)}" style="color:#4338ca;text-decoration:underline;">Unsubscribe in one click</a>' if unsubscribe_url else 'Reply with &ldquo;Unsubscribe&rdquo; anytime to pause reminders.')}
      </p>
    """
    return subject, plain, _email_shell("Daily Streak Notification", headline, inner)


def send_streak_motivation_email(
    to_email: str,
    full_name: str,
    roll_no: str = "",
    branch: str = "",
    year: str = "",
    rank: int | None = None,
    total_points: int = 0,
    solved_count: int = 0,
) -> tuple[bool, str]:
    unsub_url, unsub_hdrs = _make_unsub_meta(to_email)
    subject, plain, html_body = build_streak_motivation_email(
        full_name, roll_no, branch, year, rank=rank, total_points=total_points, solved_count=solved_count, unsubscribe_url=unsub_url
    )
    return send_via_brevo(
        to_email=to_email,
        subject=subject,
        plain=plain,
        html_body=html_body,
        to_name=full_name,
        tags=["daily-streak-notification", "pirank"],
        headers=unsub_hdrs,
    )


def build_streak_expiring_email(
    full_name: str,
    current_streak: int,
    longest_streak: int,
    hours_left: int,
    minutes_left: int,
    rank: int | None = None,
    roll_no: str = "",
    unsubscribe_url: str = "",
) -> tuple[str, str, str]:
    first_name = extract_second_name(full_name)
    safe_first = html.escape(first_name)
    safe_roll = html.escape((roll_no or "").strip())
    time_str = f"{hours_left}h {minutes_left}m" if hours_left > 0 else f"{minutes_left}m"
    day_word = "day" if current_streak == 1 else "days"

    subject = f"Heads up {first_name}: your {current_streak}-{day_word} Pi Rank streak expires in {time_str}"
    plain = (
        f"Hi {first_name},\n\n"
        f"Your {current_streak}-{day_word} Python coding streak on Pi Rank is about to expire!\n"
        f"Time remaining before midnight IST: {time_str}\n"
        + (f"Current Leaderboard Rank: #{rank}\n" if rank else "")
        + f"Best Streak: {longest_streak} {day_word}\n\n"
        f"Solve just 1 Python problem before 12:00 AM IST to save your streak:\n"
        f"https://pirank.online/problems\n\n"
        f"Keep the chain unbroken,\n"
        f"Team Pi Rank\n"
        f"https://pirank.online\n"
        + (f"\nUnsubscribe in one click: {unsubscribe_url}\n" if unsubscribe_url else "")
    )

    inner = f"""
      <p style="margin:0 0 14px 0;font-size:15.5px;line-height:1.65;color:#1d1d1f;">
        Hi <strong>{safe_first}</strong>,
      </p>
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.68;color:#424245;">
        You haven't logged a coding submission today yet — your <strong>{current_streak}-{day_word} coding streak</strong> will reset at midnight IST unless you solve at least <strong>1 problem</strong> before then.
      </p>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px 0;background-color:#fff7ed;border:1px solid #fed7aa;border-radius:12px;">
        <tr>
          <td align="center" width="34%" style="padding:14px 8px;border-right:1px solid #fed7aa;">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#9a3412;">Active Streak</div>
            <div style="font-size:22px;font-weight:800;color:#ea580c;margin-top:3px;">{current_streak}d</div>
          </td>
          <td align="center" width="33%" style="padding:14px 8px;border-right:1px solid #fed7aa;">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#9a3412;">Time Left</div>
            <div style="font-size:22px;font-weight:800;color:#dc2626;margin-top:3px;">{html.escape(time_str)}</div>
          </td>
          <td align="center" width="33%" style="padding:14px 8px;">
            <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:#9a3412;">Best Streak</div>
            <div style="font-size:22px;font-weight:800;color:#0f172a;margin-top:3px;">{longest_streak}d</div>
          </td>
        </tr>
      </table>

      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px 0;">
        <tr>
          <td style="border-radius:10px;background-color:#ea580c;">
            <a href="https://pirank.online/problems" style="display:inline-block;padding:13px 26px;font-size:14.5px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
              Save My {current_streak}-Day Streak &rarr;
            </a>
          </td>
        </tr>
      </table>

      <p style="margin:0;font-size:14px;line-height:1.65;color:#424245;">
        Don't break the chain,<br>
        <strong style="color:#1d1d1f;">Team Pi Rank</strong>
      </p>
      <p style="margin:18px 0 0 0;font-size:11.5px;line-height:1.5;color:#94a3b8;">
        Streak expiration alert for {safe_roll or 'your Pi Rank account'}. {(f'<a href="{html.escape(unsubscribe_url)}" style="color:#4338ca;text-decoration:underline;">Unsubscribe in one click</a>' if unsubscribe_url else 'Reply with &ldquo;Unsubscribe&rdquo; to pause alerts.')}
      </p>
    """
    return subject, plain, _email_shell("Streak Expiring Soon", f"Save your {current_streak}-{day_word} streak, {first_name}.", inner)


def send_streak_expiring_email(
    to_email: str,
    full_name: str,
    current_streak: int,
    longest_streak: int | None = None,
    hours_left: int | None = None,
    minutes_left: int | None = None,
    rank: int | None = None,
    roll_no: str = "",
) -> tuple[bool, str]:
    if longest_streak is None:
        longest_streak = current_streak
    if hours_left is None or minutes_left is None:
        from backend.streak_guard import time_until_ist_midnight
        h_ist, m_ist, _ = time_until_ist_midnight()
        hours_left = h_ist if hours_left is None else hours_left
        minutes_left = m_ist if minutes_left is None else minutes_left
    unsub_url, unsub_hdrs = _make_unsub_meta(to_email)
    subject, plain, html_body = build_streak_expiring_email(
        full_name, int(current_streak), int(longest_streak), int(hours_left), int(minutes_left), rank=rank, roll_no=roll_no, unsubscribe_url=unsub_url
    )
    return send_via_brevo(
        to_email=to_email,
        subject=subject,
        plain=plain,
        html_body=html_body,
        to_name=full_name,
        tags=["streak-expiring-alert", "pirank"],
        headers=unsub_hdrs,
    )


def build_sem_exam_invite_email(
    full_name: str,
    roll_no: str = "",
    branch: str = "",
    year: str = "",
    unsubscribe_url: str = "",
) -> tuple[str, str, str]:
    first_name = extract_second_name(full_name) if (full_name or "").strip() else "Student"
    safe_first = html.escape(first_name)
    meta_bits = [b for b in (branch.strip(), f"Year {year.strip()}" if year.strip() else "", "Mohan Babu University") if b]
    safe_meta = html.escape(" · ".join(meta_bits))

    subject = f"{first_name}, can you solve these 1st-Year Python Sem questions?"
    plain = (
        f"Hi {first_name},\n\n"
        f"Most 1st-year students lose easy marks in the Python Semester Exam on tricky output-prediction MCQs and edge-case coding questions.\n\n"
        f"Your classmates are already testing themselves on Pi Rank (https://pirank.online) — built for MBU Python semester prep, right in your browser with zero setup.\n\n"
        f"See what's inside pirank.online:\n"
        f"- Exact Sem-Pattern Mock Exams (20 Marks MCQs + 30 Marks Coding) with instant question-by-question mistake analysis\n"
        f"- 230+ Expected Python Coding Questions (Loops, Strings, Lists, Dicts, Functions, Recursion, OOP & File Handling) in a modern browser IDE\n"
        f"- 280+ Tricky MCQs & Pseudocode Tracing + 26 quick beginner revision chapters\n"
        f"- Live MBU Leaderboard & verified Python badges you can showcase on LinkedIn\n\n"
        f"Test yourself in 10 minutes: https://pirank.online\n\n"
        f"All the best for your Python Semester Exam,\n"
        f"Team Pi Rank · https://pirank.online\n\n"
        + (f"Unsubscribe in one click: {unsubscribe_url}\n" if unsubscribe_url else "Reply with 'Unsubscribe' anytime if you prefer not to receive exam prep updates.\n")
    )

    inner = f"""
      <p style="margin:0 0 10px 0;font-size:12.5px;font-weight:600;color:#0284c7;letter-spacing:0.02em;">{safe_meta}</p>
      <p style="margin:0 0 14px 0;font-size:15.5px;line-height:1.65;color:#1d1d1f;">
        Hi <strong>{safe_first}</strong>,
      </p>
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.68;color:#424245;">
        Most 1st-year students lose easy marks in the Python Semester Exam on tricky output-prediction MCQs and edge-case coding questions. Your classmates are already testing themselves on <strong><a href="https://pirank.online" style="color:#0071e3;text-decoration:none;">pirank.online</a></strong> — see how many of these exact sem-pattern questions you can crack in 10 minutes.
      </p>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px 0;background-color:#0f172a;border-radius:12px;overflow:hidden;">
        <tr>
          <td style="padding:16px 20px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:13px;line-height:1.7;color:#e2e8f0;">
            <div style="color:#64748b;font-size:11px;margin-bottom:4px;"># quick_challenge.py — pirank.online</div>
            <div><span style="color:#c586c0;">def</span> <span style="color:#dcdcaa;">ace_python_sem</span>(<span style="color:#9cdcfe;">you</span>):</div>
            <div style="padding-left:18px;"><span style="color:#c586c0;">return</span> <span style="color:#ce9178;">"230+ Coding Qs + 280+ MCQs + 18 Sem Mocks"</span></div>
          </td>
        </tr>
      </table>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;border-top:1px solid #f0f0f3;">
        <tr>
          <td style="padding:13px 0;border-bottom:1px solid #f0f0f3;">
            <div style="font-size:14px;font-weight:700;color:#1d1d1f;margin-bottom:3px;">Exact Semester Exam Blueprint (20M MCQs + 30M Coding)</div>
            <div style="font-size:13px;line-height:1.55;color:#6e6e73;">Take timed semester-pattern mock exams with instant scoring and question-by-question mistake analysis so you spot traps before exam day.</div>
          </td>
        </tr>
        <tr>
          <td style="padding:13px 0;border-bottom:1px solid #f0f0f3;">
            <div style="font-size:14px;font-weight:700;color:#1d1d1f;margin-bottom:3px;">230+ Expected Python Coding Questions</div>
            <div style="font-size:13px;line-height:1.55;color:#6e6e73;">Practice Loops, Strings, Lists, Tuples, Dictionaries, Functions, Recursion, OOP &amp; File Handling in a modern browser IDE with instant judging.</div>
          </td>
        </tr>
        <tr>
          <td style="padding:13px 0;">
            <div style="font-size:14px;font-weight:700;color:#1d1d1f;margin-bottom:3px;">280+ Tricky MCQs, 26 Revision Chapters &amp; LinkedIn Badges</div>
            <div style="font-size:13px;line-height:1.55;color:#6e6e73;">Revise weak topics fast, see where you stand on the live MBU leaderboard, and earn verified Python badges you can showcase on LinkedIn.</div>
          </td>
        </tr>
      </table>

      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px 0;">
        <tr>
          <td style="border-radius:10px;background-color:#0071e3;">
            <a href="https://pirank.online" style="display:inline-block;padding:13px 26px;font-size:14.5px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
              Test Yourself on Pi Rank &rarr;
            </a>
          </td>
          <td width="12"></td>
          <td>
            <a href="https://pirank.online/mocks" style="display:inline-block;padding:12px 18px;font-size:14px;font-weight:600;color:#0071e3;text-decoration:none;border:1px solid #cbd5e1;border-radius:10px;">
              Try a Sem Mock
            </a>
          </td>
        </tr>
      </table>

      <p style="margin:0;font-size:14px;line-height:1.65;color:#424245;">
        See where you rank,<br>
        <strong style="color:#1d1d1f;">Team Pi Rank</strong> &middot; <a href="https://pirank.online" style="color:#0071e3;text-decoration:none;">pirank.online</a>
      </p>
      <p style="margin:18px 0 0 0;font-size:11.5px;line-height:1.5;color:#94a3b8;">
        Python semester prep spotlight for MBU learners. {(f'<a href="{html.escape(unsubscribe_url)}" style="color:#4338ca;text-decoration:underline;">Unsubscribe in one click</a>' if unsubscribe_url else 'Reply with &ldquo;Unsubscribe&rdquo; anytime to opt out.')}
      </p>
    """
    return subject, plain, _email_shell("Python Semester Exam Prep", f"Want to score top marks in Python Sem, {first_name}?", inner)


def send_sem_exam_invite_email(
    to_email: str,
    full_name: str,
    roll_no: str = "",
    branch: str = "",
    year: str = "",
) -> tuple[bool, str]:
    unsub_url, unsub_hdrs = _make_unsub_meta(to_email)
    subject, plain, html_body = build_sem_exam_invite_email(full_name, roll_no, branch, year, unsubscribe_url=unsub_url)
    return send_via_brevo(
        to_email=to_email,
        subject=subject,
        plain=plain,
        html_body=html_body,
        to_name=full_name,
        tags=["mbu-sem-exam-invite", "pirank"],
        headers=unsub_hdrs,
    )


def build_first_code_invite_email(
    full_name: str,
    course: str = "",
    year: str = "",
    college: str = "",
) -> tuple[str, str, str]:
    first_name = extract_second_name(full_name)
    safe_first = html.escape(first_name)
    meta_bits = [b.strip() for b in (course, year, college) if b and b.strip()]
    safe_meta = html.escape(" · ".join(meta_bits))

    subject = f"{first_name}, start writing your first line of code on Pi Rank"
    plain = (
        f"Hi {first_name},\n\n"
        f"Thanks for joining Pi Rank! Now it's time to experience the world of Pi Rank — jump into our modern browser IDE and write your very first line of Python with zero setup.\n\n"
        f"What's waiting for you right now on https://pirank.online:\n"
        f"- 230+ Python Coding Challenges with instant WebAssembly execution and hidden test-case judging\n"
        f"- 26 Beginner-Friendly Guided Tutorials with runnable code blocks\n"
        f"- 280+ MCQs, Timed Mock Exams, Live Leaderboard, Daily Streaks & LinkedIn-ready Badges\n\n"
        f"Write your first line of code now: https://pirank.online/problems\n"
        f"Or start with Guided Tutorials: https://pirank.online/tutorials\n\n"
        f"See you on the leaderboard,\n"
        f"Team Pi Rank · https://pirank.online\n"
    )

    meta_html = f'<p style="margin:0 0 10px 0;font-size:12.5px;font-weight:600;color:#0284c7;letter-spacing:0.02em;">{safe_meta}</p>' if safe_meta else ""

    inner = f"""
      {meta_html}
      <p style="margin:0 0 14px 0;font-size:15.5px;line-height:1.65;color:#1d1d1f;">
        Hi <strong>{safe_first}</strong>,
      </p>
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.68;color:#424245;">
        You're officially part of <strong>Pi Rank</strong>! Now it's time to <strong>start writing your first line of code</strong> and experience the world of Pi Rank — instant browser Python IDE, real coding challenges, and your own coding streak, all with zero setup.
      </p>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 22px 0;background-color:#0f172a;border-radius:12px;overflow:hidden;">
        <tr>
          <td style="padding:16px 20px;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:13px;line-height:1.7;color:#e2e8f0;">
            <div style="color:#64748b;font-size:11px;margin-bottom:4px;"># first_line.py — pirank.online</div>
            <div><span style="color:#c586c0;">def</span> <span style="color:#dcdcaa;">enter_pirank</span>(<span style="color:#9cdcfe;">coder</span>):</div>
            <div style="padding-left:18px;"><span style="color:#c586c0;">return</span> <span style="color:#ce9178;">f"Welcome to the world of Pi Rank, {{coder}}!"</span></div>
            <div style="margin-top:4px;"><span style="color:#4ec9b0;">print</span>(<span style="color:#dcdcaa;">enter_pirank</span>(<span style="color:#ce9178;">"{safe_first}"</span>))</div>
          </td>
        </tr>
      </table>

      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 24px 0;border-top:1px solid #f0f0f3;">
        <tr>
          <td style="padding:13px 0;border-bottom:1px solid #f0f0f3;">
            <div style="font-size:14px;font-weight:700;color:#1d1d1f;margin-bottom:3px;">Instant In-Browser Python IDE</div>
            <div style="font-size:13px;line-height:1.55;color:#6e6e73;">Write and run Python right in your browser in milliseconds — syntax colors, auto-closing brackets, and instant test-case judging.</div>
          </td>
        </tr>
        <tr>
          <td style="padding:13px 0;border-bottom:1px solid #f0f0f3;">
            <div style="font-size:14px;font-weight:700;color:#1d1d1f;margin-bottom:3px;">230+ Python Challenges &amp; 26 Guided Tutorials</div>
            <div style="font-size:13px;line-height:1.55;color:#6e6e73;">Start from beginner fundamentals and level up to strings, data structures, recursion, OOP, and timed mock exams.</div>
          </td>
        </tr>
        <tr>
          <td style="padding:13px 0;">
            <div style="font-size:14px;font-weight:700;color:#1d1d1f;margin-bottom:3px;">Streaks, Live Leaderboard &amp; LinkedIn Badges</div>
            <div style="font-size:13px;line-height:1.55;color:#6e6e73;">Solve your first problem today to start your streak, unlock verified Python badges, and showcase them directly on LinkedIn.</div>
          </td>
        </tr>
      </table>

      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 22px 0;">
        <tr>
          <td style="border-radius:10px;background-color:#0071e3;">
            <a href="https://pirank.online/problems" style="display:inline-block;padding:13px 26px;font-size:14.5px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">
              Write Your First Line of Code &rarr;
            </a>
          </td>
          <td width="12"></td>
          <td>
            <a href="https://pirank.online/tutorials" style="display:inline-block;padding:12px 18px;font-size:14px;font-weight:600;color:#0071e3;text-decoration:none;border:1px solid #cbd5e1;border-radius:10px;">
              Start with Tutorials
            </a>
          </td>
        </tr>
      </table>

      <p style="margin:0;font-size:14px;line-height:1.65;color:#424245;">
        Happy coding,<br>
        <strong style="color:#1d1d1f;">Team Pi Rank</strong> &middot; <a href="https://pirank.online" style="color:#0071e3;text-decoration:none;">pirank.online</a>
      </p>
    """
    return subject, plain, _email_shell("Experience Pi Rank", f"Start writing your first line of code, {first_name}.", inner)


def extract_second_name(full_name: str) -> str:
    """Return the student's second name (given name in surname-first rosters like 'CHALLA GANESH KUMAR' -> 'Ganesh')."""
    parts = [w.strip(".,-") for w in (full_name or "").strip().split() if w.strip(".,-")]
    if not parts:
        return "Coder"
    if len(parts) >= 2:
        # If 2nd token is a single-letter initial and a 3rd token exists, use 3rd; otherwise 2nd
        if len(parts[1]) == 1 and len(parts) >= 3:
            return parts[2].title()
        return parts[1].title()
    return parts[0].title()


def build_sem1_firebase_email(full_name: str) -> tuple[str, str, str]:
    """Primary-Inbox-optimized brutal-black gradient Sem-1 Python email using the student's second name.

    Avoids Promotions triggers: single-column personal layout, 1 direct link, no giant promo banners,
    no newsletter header/footer clutter, no marketing buzzwords.
    """
    called_name = extract_second_name(full_name)
    safe_name = html.escape(called_name)

    subject = f"{called_name}, Sem 1 Question Paper is now live on Pi Rank"
    plain = (
        f"Hi {called_name},\n\n"
        f"The Sem 1 Python Question Paper is now live on Pi Rank! Test yourself with this quick 10-second output check:\n\n"
        f"  nums = [10, 20, 30, 40, 50]\n"
        f"  res = nums[1:4][::-1]\n"
        f"  print(res[0] + res[-1])\n\n"
        f"Most 1st-year students lose easy marks in Sem 1 on subtle slicing, loop boundaries, and output-prediction questions.\n"
        f"You can test yourself on 230+ Sem-1 Python problems, 280+ tricky MCQs, 18 timed mock exams, and live 1v1 friend duels right in your browser:\n\n"
        f"https://pirank.online\n\n"
        f"— Team Pi Rank\n"
    )

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#000000;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;color:#f4f4f5;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:linear-gradient(155deg,#000000 0%,#081426 48%,#000000 82%,#041a14 100%);background-color:#000000;padding:28px 14px 36px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;width:100%;background:linear-gradient(180deg,#090d16 0%,#000000 38%,#000000 100%);background-color:#000000;border-radius:20px;overflow:hidden;border:1px solid #22262f;">
          <tr>
            <td style="padding:32px 34px 34px 34px;">
              <!-- COMPACT BRAND ROW -->
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:22px;">
                <tr>
                  <td valign="middle" style="padding-right:10px;">
                    <img src="https://pirank.online/pirank-logo.png" alt="Pi Rank" width="32" height="32" style="display:block;width:32px;height:32px;border-radius:8px;border:1px solid #27272a;">
                  </td>
                  <td valign="middle" style="font-size:18px;font-weight:700;color:#ffffff;letter-spacing:-0.02em;">
                    Pi Rank
                  </td>
                </tr>
              </table>

              <h1 style="margin:0 0 18px 0;font-size:24px;line-height:1.28;font-weight:700;color:#ffffff;letter-spacing:-0.02em;">
                Sem 1 Question Paper is Now Live on Pi Rank
              </h1>

              <p style="margin:0 0 12px 0;font-size:15px;font-weight:600;line-height:1.6;color:#ffffff;">
                Hi {safe_name},
              </p>
              <p style="margin:0 0 20px 0;font-size:14.5px;line-height:1.68;color:#a1a1aa;">
                The Sem 1 Python Question Paper is now live on Pi Rank! Practice real exam-pattern coding questions, output prediction, and timed mock tests directly in your browser:
              </p>

              <!-- CRISP CODE PUZZLE BLOCK -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 22px 0;background-color:#09090b;border:1px solid #27272a;border-radius:12px;overflow:hidden;">
                <tr>
                  <td style="padding:9px 15px;border-bottom:1px solid #1f242d;background-color:#0f172a;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td style="font-family:Consolas,Menlo,monospace;font-size:11.5px;color:#94a3b8;">sem1_check.py</td>
                        <td align="right" style="font-family:Consolas,Menlo,monospace;font-size:11.5px;font-weight:700;color:#fbbf24;">Output?</td>
                      </tr>
                    </table>
                  </td>
                </tr>
                <tr>
                  <td style="padding:15px;font-family:Consolas,Menlo,monospace;font-size:13.5px;line-height:1.75;color:#e2e8f0;">
                    <div>nums = [<span style="color:#34d399;">10</span>, <span style="color:#34d399;">20</span>, <span style="color:#34d399;">30</span>, <span style="color:#34d399;">40</span>, <span style="color:#34d399;">50</span>]</div>
                    <div>res = nums[<span style="color:#34d399;">1</span>:<span style="color:#34d399;">4</span>][::<span style="color:#f87171;">-1</span>]</div>
                    <div><span style="color:#38bdf8;">print</span>(res[<span style="color:#34d399;">0</span>] + res[<span style="color:#f87171;">-1</span>])</div>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 24px 0;font-size:14.5px;line-height:1.68;color:#a1a1aa;">
                On Pi Rank, you can run Python right in your browser, solve 230+ Sem-1 challenges, take 18 timed mock exams (20M MCQs + 30M Coding), and compete in live 1v1 duels with classmates.
              </p>

              <!-- SINGLE DIRECT LINK CTA (PRIMARY INBOX FRIENDLY) -->
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 26px 0;">
                <tr>
                  <td style="border-radius:999px;background:linear-gradient(90deg,#0284c7 0%,#10b981 100%);background-color:#0284c7;">
                    <a href="https://pirank.online" style="display:inline-block;padding:12px 26px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">
                      Open Sem 1 Question Paper &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <p style="margin:0;font-size:13.5px;line-height:1.6;color:#71717a;">
                &mdash; <strong style="color:#e4e4e7;">Team Pi Rank</strong> &middot; pirank.online
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""
    return subject, plain, html_body


def send_sem1_firebase_email(to_email: str, full_name: str) -> tuple[bool, str]:
    subject, plain, html_body = build_sem1_firebase_email(full_name)
    return send_via_brevo(
        to_email=to_email,
        subject=subject,
        plain=plain,
        html_body=html_body,
        to_name=extract_second_name(full_name),
        tags=["sem1-check"],
    )


def build_emotional_comeback_email(
    full_name: str,
    rank: int = 0,
    solved_count: int = 0,
    total_problems: int = 230,
    longest_streak: int = 0,
) -> tuple[str, str, str]:
    """Emotional brutal-black gradient re-engagement email for leaderboard coders who stopped coding."""
    called_name = extract_second_name(full_name)
    safe_name = html.escape(called_name)
    total_problems = max(1, int(total_problems or 230))
    solved = max(0, int(solved_count or 0))
    remaining = max(0, total_problems - solved)
    pct = min(100, max(2 if solved > 0 else 0, round((solved / total_problems) * 100)))
    rank_label = f"#{rank}" if rank and rank > 0 else "Leaderboard"
    streak_label = f"{longest_streak}d best" if longest_streak and longest_streak > 0 else "Waiting to spark"

    subject = f"{called_name}, your seat on the leaderboard is still waiting for you"
    plain = (
        f"Hi {called_name},\n\n"
        f"You already did the hardest part — you showed up, wrote real Python, and earned {rank_label} on the Pi Rank leaderboard ({solved}/{total_problems} solved).\n\n"
        f"Lately, your editor has been quiet. We get it — classes get hectic, life gets busy, and skipping one day quietly turns into a week. "
        f"But every single problem you solved before still counts, and the version of you who started this wanted to finish strong.\n\n"
        f"Your spot is still waiting, and {remaining} challenges are left to complete the portal before Sem 1. "
        f"You don't have to finish everything tonight — just come back for one problem, see that green 'All Tests Passed' again, and finish what you started.\n\n"
        f"Come back to Pi Rank: https://pirank.online/problems\n\n"
        f"We're rooting for you,\n"
        f"— Team Pi Rank · pirank.online\n"
    )

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#000000;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;color:#f4f4f5;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:linear-gradient(155deg,#000000 0%,#1a0b14 44%,#000000 78%,#191105 100%);background-color:#000000;padding:28px 14px 36px 14px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;width:100%;background:linear-gradient(180deg,#110c10 0%,#050507 36%,#000000 100%);background-color:#000000;border-radius:22px;overflow:hidden;border:1px solid #272229;">
          <tr>
            <td style="padding:34px 34px 34px 34px;">
              <!-- BRAND ROW -->
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:24px;">
                <tr>
                  <td valign="middle" style="padding-right:10px;">
                    <img src="https://pirank.online/pirank-logo.png" alt="Pi Rank" width="32" height="32" style="display:block;width:32px;height:32px;border-radius:8px;border:1px solid #2e2930;">
                  </td>
                  <td valign="middle" style="font-size:18px;font-weight:700;color:#ffffff;letter-spacing:-0.02em;">
                    Pi Rank
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 10px 0;font-size:11.5px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#f59e0b;">
                DON&rsquo;T STOP HALFWAY
              </p>

              <h1 style="margin:0 0 20px 0;font-size:25px;line-height:1.28;font-weight:700;color:#ffffff;letter-spacing:-0.02em;">
                Your seat on the leaderboard is still waiting, {safe_name}.
              </h1>

              <p style="margin:0 0 14px 0;font-size:15px;line-height:1.72;color:#d4d4d8;">
                You already did the hardest part &mdash; you showed up, wrote real Python, and earned <strong style="color:#ffffff;">{rank_label}</strong> on the Pi Rank leaderboard.
              </p>

              <p style="margin:0 0 22px 0;font-size:14.5px;line-height:1.72;color:#a1a1aa;">
                Lately, your editor has been quiet. We get it &mdash; classes pile up, days slip by, and missing one coding session quietly turns into a week. But the hours you already put in still count, and the version of you who started this journey wanted to <strong style="color:#f4f4f5;">finish the portal strong</strong>.
              </p>

              <!-- PERSONAL PROGRESS CARD -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px 0;background:linear-gradient(135deg,#0c0a0f 0%,#140f14 100%);background-color:#0c0a0f;border:1px solid #2a2430;border-radius:14px;overflow:hidden;">
                <tr>
                  <td style="padding:18px 20px 14px 20px;">
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                      <tr>
                        <td width="33%" style="padding-right:8px;">
                          <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#71717a;margin-bottom:4px;">Your Rank</div>
                          <div style="font-size:20px;font-weight:700;color:#ffffff;">{rank_label}</div>
                        </td>
                        <td width="34%" style="padding:0 8px;border-left:1px solid #232028;">
                          <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#71717a;margin-bottom:4px;">Completed</div>
                          <div style="font-size:20px;font-weight:700;color:#fbbf24;">{solved}<span style="font-size:13px;font-weight:500;color:#71717a;">/{total_problems}</span></div>
                        </td>
                        <td width="33%" style="padding-left:10px;border-left:1px solid #232028;">
                          <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.08em;color:#71717a;margin-bottom:4px;">Streak</div>
                          <div style="font-size:15px;font-weight:700;color:#f472b6;padding-top:3px;">{streak_label}</div>
                        </td>
                      </tr>
                    </table>

                    <!-- PROGRESS BAR -->
                    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:16px;background-color:#1c1921;border-radius:999px;overflow:hidden;">
                      <tr>
                        <td width="{pct}%" style="height:6px;background:linear-gradient(90deg,#f59e0b 0%,#ec4899 100%);background-color:#f59e0b;border-radius:999px;font-size:0;line-height:0;">&nbsp;</td>
                        <td width="{100 - pct}%" style="height:6px;font-size:0;line-height:0;">&nbsp;</td>
                      </tr>
                    </table>
                    <div style="margin-top:8px;font-size:12px;color:#71717a;">
                      <strong style="color:#d4d4d8;">{remaining}</strong> challenges left to complete the portal
                    </div>
                  </td>
                </tr>
              </table>

              <p style="margin:0 0 26px 0;font-size:14.5px;line-height:1.72;color:#a1a1aa;">
                You don&rsquo;t need to finish everything tonight. Just come back for <strong style="color:#ffffff;">one problem</strong>, feel that green <em style="color:#34d399;font-style:normal;font-weight:600;">All Tests Passed</em> again, and finish what you started.
              </p>

              <!-- SINGLE DIRECT CTA -->
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 28px 0;">
                <tr>
                  <td style="border-radius:999px;background:linear-gradient(90deg,#f59e0b 0%,#ec4899 100%);background-color:#f59e0b;">
                    <a href="https://pirank.online/problems" style="display:inline-block;padding:13px 28px;font-size:14px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:999px;">
                      Come Back &amp; Finish Strong &rarr;
                    </a>
                  </td>
                </tr>
              </table>

              <p style="margin:0;font-size:13.5px;line-height:1.65;color:#71717a;">
                We&rsquo;re rooting for you,<br>
                <strong style="color:#e4e4e7;">Team Pi Rank</strong> &middot; pirank.online
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""
    return subject, plain, html_body


def send_emotional_comeback_email(
    to_email: str,
    full_name: str,
    rank: int = 0,
    solved_count: int = 0,
    total_problems: int = 230,
    longest_streak: int = 0,
) -> tuple[bool, str]:
    subject, plain, html_body = build_emotional_comeback_email(
        full_name=full_name,
        rank=rank,
        solved_count=solved_count,
        total_problems=total_problems,
        longest_streak=longest_streak,
    )
    return send_via_brevo(
        to_email=to_email,
        subject=subject,
        plain=plain,
        html_body=html_body,
        to_name=extract_second_name(full_name),
        tags=["leaderboard-comeback"],
    )


# ==================== OPT-IN NEWSLETTER & COMPLIANT CAMPAIGNS (BREVO) ====================

def _newsletter_secret() -> bytes:
    secret = (
        os.environ.get("NEWSLETTER_SECRET")
        or os.environ.get("PYRANK_DB_SECRET")
        or os.environ.get("PYRANK_AES_KEY")
        or os.environ.get("SECRET_KEY")
        or os.environ.get("SESSION_SECRET")
        or os.environ.get("BREVO_API_KEY")
        or ""
    ).strip()
    if not secret:
        raise RuntimeError("Missing token signing secret (set NEWSLETTER_SECRET or PYRANK_DB_SECRET).")
    return secret.encode("utf-8")


def make_newsletter_token(email: str, purpose: str = "confirm") -> str:
    """Create a stateless HMAC-SHA256 signed token for double opt-in / unsubscribe."""
    import base64
    import hashlib
    import hmac
    import time

    norm = (email or "").strip().lower()
    ts = int(time.time())
    payload = f"{purpose}|{norm}|{ts}".encode("utf-8")
    b64 = base64.urlsafe_b64encode(payload).rstrip(b"=").decode("ascii")
    sig = hmac.new(_newsletter_secret(), b64.encode("ascii"), hashlib.sha256).hexdigest()[:32]
    return f"{b64}.{sig}"


def verify_newsletter_token(token: str, purpose: str = "confirm", max_age_sec: int = 86400 * 30) -> str | None:
    """Verify a signed newsletter token and return the normalized email, or None if invalid."""
    import base64
    import hashlib
    import hmac
    import time

    if not token or "." not in token:
        return None
    try:
        b64, sig = token.rsplit(".", 1)
        expected = hmac.new(_newsletter_secret(), b64.encode("ascii"), hashlib.sha256).hexdigest()[:32]
        if not hmac.compare_digest(sig, expected):
            return None
        padded = b64 + "=" * (-len(b64) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8")
        tok_purpose, email, ts_str = decoded.split("|", 2)
        if tok_purpose != purpose:
            return None
        age = time.time() - int(ts_str)
        if age < -60:
            return None
        if purpose == "activate" and age > 86400 * 2:
            return None
        if purpose == "confirm" and age > max_age_sec:
            return None
        if "@" not in email or "." not in email.split("@", 1)[-1]:
            return None
        return email.strip().lower()
    except Exception:
        return None


def brevo_upsert_contact(
    email: str,
    list_ids: list[int] | None = None,
    attributes: dict | None = None,
    email_blacklisted: bool = False,
) -> tuple[bool, str]:
    """Add or update a consented subscriber (or blacklist on unsubscribe) in Brevo."""
    api_key = os.environ.get("BREVO_API_KEY", "").strip()
    if not api_key:
        return False, "BREVO_API_KEY is not configured"
    payload: dict = {
        "email": (email or "").strip().lower(),
        "updateEnabled": True,
        "emailBlacklisted": bool(email_blacklisted),
    }
    if list_ids:
        payload["listIds"] = [int(x) for x in list_ids if int(x) > 0]
    if attributes:
        payload["attributes"] = attributes
    req = urllib.request.Request(
        "https://api.brevo.com/v3/contacts",
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={
            "api-key": api_key,
            "accept": "application/json",
            "content-type": "application/json",
            "user-agent": "PiRank-Mailer/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            if resp.status < 400:
                return True, ""
            return False, f"Brevo HTTP {resp.status}"
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", errors="ignore")[:220]
        return False, f"Brevo HTTP {e.code}: {detail}"
    except Exception as e:
        return False, str(e)


def send_newsletter_confirm_email(
    to_email: str,
    confirm_url: str,
    unsubscribe_url: str,
) -> tuple[bool, str]:
    """Send double opt-in confirmation email for Python coding tips & weekly challenges."""
    subject = "Confirm your Pi Rank weekly Python challenges subscription"
    plain = (
        "Hi there,\n\n"
        "You requested weekly Python coding tips and beginner-friendly 1v1 challenges from Pi Rank (pirank.online).\n\n"
        f"Confirm your subscription here:\n{confirm_url}\n\n"
        "If you did not request this, you can safely ignore this email or unsubscribe:\n"
        f"{unsubscribe_url}\n"
    )
    inner = f"""
      <p style="margin:0 0 14px;color:#334155;font-size:15px;line-height:1.6;">
        Thanks for joining the <strong>Pi Rank</strong> community! Click below to confirm you want to receive weekly Python coding tips and beginner-friendly 1v1 challenges.
      </p>
      <div style="margin:24px 0;text-align:center;">
        <a href="{html.escape(confirm_url)}" style="display:inline-block;padding:12px 26px;border-radius:10px;background:#4338ca;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none;">
          Confirm Subscription &rarr;
        </a>
      </div>
      <p style="margin:0 0 8px;color:#64748b;font-size:12.5px;line-height:1.5;">
        If you didn't request this, ignore this email or <a href="{html.escape(unsubscribe_url)}" style="color:#4338ca;">unsubscribe with one click</a>.
      </p>
    """
    html_body = _email_shell("DOUBLE OPT-IN", "Confirm your subscription", inner)
    headers = {
        "List-Unsubscribe": f"<{unsubscribe_url}>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    }
    return _send_email_raw(
        to_email=to_email,
        subject=subject,
        plain=plain,
        html_body=html_body,
        tags=["newsletter-confirm"],
        headers=headers,
    )


def build_optin_campaign_email(
    full_name: str,
    subject: str,
    eyebrow: str,
    headline: str,
    body_paragraphs: list[str],
    cta_label: str,
    cta_url: str,
    unsubscribe_url: str,
) -> tuple[str, str, str]:
    """Build a compliant styled marketing/re-engagement email with one-click unsubscribe."""
    called_name = extract_second_name(full_name)
    safe_name = html.escape(called_name)
    paras_html = "".join(
        f'<p style="margin:0 0 14px;color:#334155;font-size:15px;line-height:1.65;">{p}</p>'
        for p in body_paragraphs
    )
    inner = f"""
      <p style="margin:0 0 14px;color:#0f172a;font-size:15px;">Hi <strong>{safe_name}</strong>,</p>
      {paras_html}
      <div style="margin:24px 0;text-align:center;">
        <a href="{html.escape(cta_url)}" style="display:inline-block;padding:12px 26px;border-radius:10px;background:#4338ca;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none;">
          {html.escape(cta_label)}
        </a>
      </div>
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:22px 0 14px;" />
      <p style="margin:0;color:#64748b;font-size:12px;line-height:1.5;text-align:center;">
        You're receiving this because you signed up for Pi Rank or opted in to weekly Python tips.<br />
        <a href="{html.escape(unsubscribe_url)}" style="color:#4338ca;text-decoration:underline;">Unsubscribe in one click</a> &middot; <a href="https://pirank.online/privacy" style="color:#64748b;">Privacy Policy</a>
      </p>
    """
    html_body = _email_shell(eyebrow, headline, inner)
    plain = (
        f"Hi {called_name},\n\n"
        f"{headline}\n\n"
        f"{cta_label}: {cta_url}\n\n"
        f"Unsubscribe anytime: {unsubscribe_url}\n"
    )
    return subject, plain, html_body

def send_activation_email(to_email: str, full_name: str, activate_url: str) -> tuple[bool, str]:
    """Send account activation email after manual signup."""
    called_name = extract_second_name(full_name)
    safe_name = html.escape(called_name)
    subject = "Activate your Pi Rank account"
    plain = (
        f"Hi {called_name},\n\n"
        "Welcome to Pi Rank! Click the link below to activate your account:\n"
        f"{activate_url}\n\n"
        "Once activated, you can sign in with your email & password or Sign in with Google.\n"
    )
    inner = f"""
      <p style="margin:0 0 14px;color:#0f172a;font-size:15px;">Hi <strong>{safe_name}</strong>,</p>
      <p style="margin:0 0 14px;color:#334155;font-size:15px;line-height:1.6;">
        Click the button below to activate your <strong>Pi Rank</strong> account. Once activated, you can sign in using either your email &amp; password or <strong>Sign in with Google</strong>.
      </p>
      <div style="margin:24px 0;text-align:center;">
        <a href="{html.escape(activate_url)}" style="display:inline-block;padding:12px 26px;border-radius:10px;background:#4338ca;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none;">
          Activate My Account &rarr;
        </a>
      </div>
      <p style="margin:0;color:#64748b;font-size:12.5px;line-height:1.5;">
        If you did not create this account, you can safely ignore this email.
      </p>
    """
    html_body = _build_pirank_email(
        to_email=to_email,
        eyebrow="Account Activation",
        title="Activate your account.",
        body_text=f"Hi {safe_name}, tap the button below to activate your Pi Rank account and start coding.",
        cta_text="Activate Account",
        cta_url=activate_url,
        note_text="If you did not create this account, you can safely ignore this email.",
    )
    return _send_email_raw(
        to_email=to_email,
        subject=subject,
        plain=plain,
        html_body=html_body,
        to_name=full_name,
        tags=["account-activation"],
    )

def send_delete_account_otp_email(to_email: str, full_name: str, otp_code: str) -> None:
    """Send a dedicated high-warning Delete Account OTP email via Resend."""
    called_name = extract_second_name(full_name) if (full_name or "").strip() else "Student"
    safe_name = html.escape(called_name)
    safe_otp = html.escape(str(otp_code))
    subject = f"Pi Rank — Confirm Account Deletion Code: {otp_code}"
    plain = (
        f"Hello {called_name},\n\n"
        "We received a request to PERMANENTLY DELETE your Pi Rank account.\n"
        "Deleting your account will erase your entire data, coding progress, streaks, and journey.\n\n"
        f"Your 6-digit Deletion Verification Code (OTP): {otp_code}\n\n"
        "This code expires in 10 minutes.\n"
        "If you did NOT request this, ignore this email and change your password immediately.\n\n"
        "Pi Rank · https://pirank.online\n"
    )
    inner = f"""
      <p style="margin:0 0 12px;color:#0f172a;font-size:15px;">Hello <strong>{safe_name}</strong>,</p>
      <div style="margin:0 0 16px;padding:12px 14px;border-radius:10px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;font-size:13.5px;line-height:1.55;">
        <strong>Warning:</strong> You requested to <strong>permanently delete</strong> your Pi Rank account. This will erase your entire data, coding progress, streaks, and journey. This cannot be undone.
      </div>
      <p style="margin:0 0 10px;color:#334155;font-size:14.5px;">Enter this 6-digit verification code to confirm deletion:</p>
      <div style="margin:18px 0;padding:18px 20px;border-radius:14px;background:#fef2f2;border:1.5px solid #f87171;text-align:center;">
        <span style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:800;letter-spacing:8px;color:#b91c1c;">{safe_otp}</span>
      </div>
      <p style="margin:0;color:#64748b;font-size:12.5px;line-height:1.5;">
        This code expires in <strong>10 minutes</strong>. If you did <strong>not</strong> request account deletion, safely ignore this email and change your password immediately.
      </p>
    """
    html_body = _build_pirank_email(
        to_email=to_email,
        eyebrow="Account Deletion",
        title="Confirm deletion.",
        warning_text="This will permanently erase your account, coding progress, streaks, and journey. This cannot be undone.",
        body_text=f"Hi {safe_name}, enter this 6-digit code to confirm deleting your Pi Rank account.",
        code_value=str(otp_code),
        note_text="Expires in 10 minutes. If you did not request this, ignore this email and change your password.",
    )
    resend_key = os.environ.get("RESEND_API_KEY", "").strip()
    if resend_key:
        from_addr = os.environ.get("RESEND_FROM", "Pi Rank <onboarding@resend.dev>").strip()
        resp = httpx.post(
            "https://api.resend.com/emails",
            headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
            json={"from": from_addr, "to": [to_email], "subject": subject, "text": plain, "html": html_body},
            timeout=15.0,
        )
        if resp.status_code >= 400:
            if is_brevo_configured():
                ok, _ = send_via_brevo(to_email, subject, plain, html_body, to_name=full_name, tags=["delete-otp"])
                if ok:
                    return
            raise RuntimeError(f"Resend error ({resp.status_code}): {resp.text[:200]}")
        return
    if is_brevo_configured():
        ok, berr = send_via_brevo(to_email, subject, plain, html_body, to_name=full_name, tags=["delete-otp"])
        if ok:
            return
        raise RuntimeError(f"Brevo error: {berr}")
    raise RuntimeError("RESEND_API_KEY is not configured.")


def _pw_reset_secret() -> bytes:
    raw = (
        os.environ.get("PYRANK_SESSION_SECRET", "").strip()
        or os.environ.get("SESSION_SECRET", "").strip()
        or os.environ.get("PYRANK_DB_SECRET", "").strip()
    )
    if not raw:
        raise RuntimeError("Missing PYRANK_SESSION_SECRET or PYRANK_DB_SECRET for password reset tokens.")
    return raw.encode("utf-8")


def _pw_hash_fp(pw_hash: str) -> str:
    import hashlib
    h = (pw_hash or "").strip()
    if not h:
        return ""
    return hashlib.sha256(h.encode("utf-8")).hexdigest()[:16]


def make_password_reset_token(student_id: int, roll_no: str, pw_hash: str = "") -> str:
    """Create a URL-safe HMAC-signed single-use password reset token bound to current password_hash."""
    import base64 as _b64, hashlib, hmac, time as _time
    ts = int(_time.time())
    fp = _pw_hash_fp(pw_hash)
    payload = f"pwreset2|{int(student_id)}|{(roll_no or '').strip()}|{ts}|{fp}"
    sig = hmac.new(_pw_reset_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    raw = f"{payload}|{sig}".encode("utf-8")
    return _b64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def verify_password_reset_token(token: str, max_age_sec: int = 1800, current_pw_hash: str | None = None) -> dict | None:
    """Verify a password reset token. If current_pw_hash is supplied, enforces single-use binding."""
    import base64 as _b64, hashlib, hmac, time as _time
    t = (token or "").strip()
    if not t:
        return None
    try:
        pad = "=" * ((4 - len(t) % 4) % 4)
        decoded = _b64.urlsafe_b64decode(t + pad).decode("utf-8")
        parts = decoded.split("|")
        if len(parts) == 6 and parts[0] == "pwreset2":
            _, sid_s, roll_no, ts_s, fp, sig = parts
            ts = int(ts_s)
            sid = int(sid_s)
            if _time.time() - ts > max_age_sec or ts > _time.time() + 60:
                return None
            payload = f"pwreset2|{sid}|{roll_no}|{ts}|{fp}"
            exp_sig = hmac.new(_pw_reset_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(exp_sig, sig):
                return None
            if current_pw_hash is not None and fp:
                if not hmac.compare_digest(fp, _pw_hash_fp(current_pw_hash)):
                    return None
            return {"student_id": sid, "roll_no": roll_no, "pw_fp": fp}
        return None
    except Exception:
        return None


def make_public_password_reset_token(email: str, pw_hash: str = "") -> str:
    """Create a URL-safe HMAC-signed single-use password reset token for public user_store accounts."""
    import base64 as _b64, hashlib, hmac, time as _time
    em = (email or "").strip().lower()
    ts = int(_time.time())
    fp = _pw_hash_fp(pw_hash)
    payload = f"pwreset_pub1|{em}|{ts}|{fp}"
    sig = hmac.new(_pw_reset_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
    raw = f"{payload}|{sig}".encode("utf-8")
    return _b64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def verify_public_password_reset_token(token: str, max_age_sec: int = 1800, current_pw_hash: str | None = None) -> dict | None:
    """Verify a public account password reset token and enforce single-use binding via current_pw_hash."""
    import base64 as _b64, hashlib, hmac, time as _time
    t = (token or "").strip()
    if not t:
        return None
    try:
        pad = "=" * ((4 - len(t) % 4) % 4)
        decoded = _b64.urlsafe_b64decode(t + pad).decode("utf-8")
        parts = decoded.split("|")
        if len(parts) == 5 and parts[0] == "pwreset_pub1":
            _, em, ts_s, fp, sig = parts
            em = (em or "").strip().lower()
            ts = int(ts_s)
            if not em or "@" not in em:
                return None
            if _time.time() - ts > max_age_sec or ts > _time.time() + 60:
                return None
            payload = f"pwreset_pub1|{em}|{ts}|{fp}"
            exp_sig = hmac.new(_pw_reset_secret(), payload.encode("utf-8"), hashlib.sha256).hexdigest()
            if not hmac.compare_digest(exp_sig, sig):
                return None
            if current_pw_hash is not None and fp:
                if not hmac.compare_digest(fp, _pw_hash_fp(current_pw_hash)):
                    return None
            return {"email": em, "pw_fp": fp, "is_public": True}
        return None
    except Exception:
        return None


def send_password_reset_link_email(to_email: str, full_name: str, roll_no: str, reset_url: str) -> tuple[bool, str]:
    """Send a direct one-click password reset link email via Resend (with Brevo fallback)."""
    clean_name = extract_second_name(full_name) if (full_name or "").strip() else "Student"
    safe_name = html.escape(clean_name)
    safe_roll = html.escape((roll_no or "").strip())
    safe_url = html.escape(reset_url, quote=True)
    subject = "Reset your Pi Rank password"
    plain = (
        f"Hi {clean_name},\n\n"
        f"Click the link below to set your password for Pi Rank ({roll_no}):\n"
        f"{reset_url}\n\n"
        "This link expires in 30 minutes.\n"
        "If you did not request this, you can safely ignore this email.\n"
    )
    inner = f"""
      <p style="margin:0 0 14px;color:#0f172a;font-size:15px;">Hi <strong>{safe_name}</strong>,</p>
      <p style="margin:0 0 16px;color:#334155;font-size:15px;line-height:1.6;">
        Click the button below to set your personal password for <strong>Pi Rank</strong>{f' (<code>{safe_roll}</code>)' if safe_roll else ''}.
      </p>
      <div style="margin:26px 0;text-align:center;">
        <a href="{safe_url}" style="display:inline-block;padding:13px 28px;border-radius:10px;background:#0a0a0a;color:#ffffff;font-weight:700;font-size:15px;text-decoration:none;">
          Reset My Password &rarr;
        </a>
      </div>
      <p style="margin:0 0 10px;color:#64748b;font-size:12.5px;line-height:1.5;">
        This link expires in <strong>30 minutes</strong>. If the button does not work, copy and paste this URL into your browser:
      </p>
      <p style="margin:0 0 14px;color:#334155;font-size:12px;word-break:break-all;">{safe_url}</p>
      <p style="margin:0;color:#64748b;font-size:12px;">
        If you did not request this, you can safely ignore this email.
      </p>
    """
    html_body = _build_pirank_email(
        to_email=to_email,
        eyebrow="Password Reset",
        title="Set your password.",
        body_text=f"Hi {safe_name}" + (f" ({safe_roll})" if safe_roll else "") + ", tap below to set your personal password for Pi Rank.",
        cta_text="Set Password",
        cta_url=reset_url,
        note_text="This link expires in 30 minutes. If you did not request this, you can safely ignore this email.",
    )
    return _send_email_raw(to_email, subject, plain, html_body)


def send_nudge_email(to_email: str, to_name: str, from_name: str) -> tuple[bool, str]:
    """Send an automatic email when a friend nudges the user to keep their streak alive."""
    to_email = (to_email or "").strip().lower()
    if not to_email or "@" not in to_email:
        return False, "Invalid recipient email"
    sender_label = extract_second_name(from_name) if (from_name or "").strip() else "Your friend"
    first = extract_second_name(to_name) if to_name else "Coder"
    subject = f"{sender_label} nudged you on Pi Rank — keep your streak alive!"
    plain = (
        f"Hi {first},\n\n"
        f"{sender_label} just nudged you on Pi Rank to solve a Python problem today and keep your coding streak alive.\n\n"
        f"Jump back in: https://pirank.online\n\n"
        f"— Pi Rank"
    )
    html_body = _build_pirank_email(
        to_email=to_email,
        eyebrow="Streak Nudge",
        title=f"{sender_label} nudged you!",
        body_text=(
            f"Hi {html.escape(first)}, {html.escape(sender_label)} just nudged you on Pi Rank! "
            "Solve one quick Python challenge today to keep your coding streak alive."
        ),
        cta_text="Solve Today's Challenge →",
        cta_url="https://pirank.online",
        note_text="Keep your streak alive — even one problem counts.",
    )
    return _send_email_raw(to_email, subject, plain, html_body, to_name=to_name, tags=["nudge"])
