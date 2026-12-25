from pathlib import Path
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.lib.enums import TA_LEFT
root=Path(__file__).resolve().parents[1]
out=root/"public/downloads/PST-Pulse-Installation-Guide.pdf"
styles=getSampleStyleSheet()
styles.add(ParagraphStyle(name="Brand",fontName="Helvetica-Bold",fontSize=29,leading=34,textColor=colors.HexColor("#172c49"),spaceAfter=6))
styles.add(ParagraphStyle(name="Sub",fontSize=11,leading=15,textColor=colors.HexColor("#695b83"),spaceAfter=18))
styles.add(ParagraphStyle(name="Section",fontName="Helvetica-Bold",fontSize=15,leading=19,textColor=colors.HexColor("#622bbd"),spaceBefore=13,spaceAfter=7))
styles.add(ParagraphStyle(name="Copy",fontSize=10.6,leading=15.5,textColor=colors.HexColor("#2b2440"),spaceAfter=7))
doc=SimpleDocTemplate(str(out),pagesize=A4,leftMargin=42,rightMargin=42,topMargin=40,bottomMargin=42)
story=[Paragraph("PST Pulse",styles["Brand"]),Paragraph("Morning PST Report | Windows installation guide | v2.7.0",styles["Sub"])]
def section(name,paragraphs):
 story.append(Paragraph(name,styles["Section"]))
 for p in paragraphs:story.append(Paragraph(p,styles["Copy"]))
section("01  Install or update",[
 "Open <b>morning-aging-report-generator.vercel.app</b> and select <b>Tools</b>. Download <b>PST-Pulse-Setup-Offline.exe</b>, then open it. Requires Windows 64-bit. Internet is needed to download the installer and access the website or Gmail, not for installation.",
 "Follow the graphical installation progress. Setup unpacks the bundled Node.js runtime and processor dependencies, then verifies that they load. No npm downloads or manual CMD commands are needed. Windows may require approval for the unsigned installer; use only the file from the project's official Tools page.",
 "If updating, finish all CSV processing, downloads and email sends first. Setup preserves your existing local reports, processor key and Gmail credentials. If asked to stop the older running version, confirm only after its work is finished."
])
section("02  Open the dashboard",[
 "Double-click the new <b>PST Pulse</b> desktop shortcut. The processor starts in the background and the website opens automatically. No CMD window is needed.",
 "On a new browser, open Windows Start menu &gt; <b>PST Pulse - Connection Key</b>. Approve copying the private key, then paste it into the website's Processor Offline panel and select Connect Processor. Do not share this key."
])
section("03  Configure Gmail and reports",[
 "If this PC is new, select the approved Google Desktop OAuth JSON during setup. If you skip it, rerun setup when ready. On the dashboard connect your approved @delhivery.com Gmail account and authorize sending.",
 "Each report has separate To, CC, subject and body settings. Paste bulk recipients, correct any red invalid entries and save. In <b>Default Signature</b>, paste your rich-text signature or add a logo, then save it once for all three reports."
])
section("04  Troubleshooting and data",[
 "For a failed install or startup, check <b>%LOCALAPPDATA%\u005cMorningAging\u005clogs</b> (setup.log or processor.log). Allow browser Local Network / Loopback access if prompted. Reopen the desktop shortcut after an update.",
 "Your generated report files, credentials and key stay in your Windows profile. Never share credentials or OAuth tokens. Clear All Data removes reports only when you confirm; processing a new CSV replaces old reports."
])
def footer(c,d):
 w,h=A4;c.setStrokeColor(colors.HexColor("#e6dff3"));c.line(42,33,w-42,33);c.setFont("Helvetica",8);c.setFillColor(colors.HexColor("#766b89"));c.drawString(42,20,"PST Pulse | Local processing, private report data");c.drawRightString(w-42,20,str(d.page))
doc.build(story,onFirstPage=footer,onLaterPages=footer)
