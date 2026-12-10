import csv
import io
from datetime import date, datetime, timezone

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sqlalchemy.orm import Session

from business_api.database import get_db
from business_api.dependencies import require_owner
from business_api.models import Business, User
from business_api.services.analytics import build_dashboard_summary

router = APIRouter(prefix="/reports", tags=["reports"])


def _summary(session: Session, user: User, start: date | None, end: date | None):
    business = session.get(Business, user.business_id)
    if business is None:
        from fastapi import HTTPException

        raise HTTPException(status_code=403, detail="Business account is unavailable.")
    return build_dashboard_summary(session, user, business, start, end)


def _rows(summary: dict, generated_at: datetime) -> list[list[str]]:
    metrics = summary["metrics"]
    definitions = summary["calculation_definitions"]
    return [
        ["Metric", "Calculated value", "Calculation"],
        ["Total customers", str(metrics["total_customers"]), "Current tenant customer records"],
        ["Total events", str(metrics["total_events"]), "Current tenant event records"],
        ["Upcoming events", str(metrics["upcoming_events"]), "Future planned, booked or in-progress events"],
        ["Completed events", str(metrics["completed_events"]), "Events with completed status"],
        ["Cancelled events", str(metrics["cancelled_events"]), "Events with cancelled status"],
        ["Recorded revenue", str(metrics["revenue"]), definitions["revenue"]],
        ["Outstanding payments", str(metrics["outstanding_payments"]), definitions["outstanding_payments"]],
        ["Recorded expenses", str(metrics["expenses"]), definitions["expenses"]],
        ["Net profit", str(metrics["net_profit"]), definitions["net_profit"]],
        ["Reporting period", f'{summary["reporting_period"]["start"]} to {summary["reporting_period"]["end"]}', ""],
        ["Data source", summary["data_source"], ""],
        ["Generated at (UTC)", generated_at.isoformat(), ""],
        ["Currency", summary["currency"], ""],
    ]


@router.get("/summary.csv")
def summary_csv(
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    summary = _summary(session, user, start, end)
    generated_at = datetime.now(timezone.utc)
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerows(_rows(summary, generated_at))
    filename = f'ameera-business-report-{summary["reporting_period"]["start"]}.csv'
    return Response(
        content=output.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/summary.pdf")
def summary_pdf(
    start: date | None = Query(default=None),
    end: date | None = Query(default=None),
    user: User = Depends(require_owner),
    session: Session = Depends(get_db),
):
    summary = _summary(session, user, start, end)
    generated_at = datetime.now(timezone.utc)
    output = io.BytesIO()
    document = SimpleDocTemplate(output, pagesize=A4, title="AMEERA business report")
    styles = getSampleStyleSheet()
    content = [
        Paragraph("AMEERA Business Report", styles["Title"]),
        Paragraph(
            f'Reporting period: {summary["reporting_period"]["start"]} to {summary["reporting_period"]["end"]}',
            styles["BodyText"],
        ),
        Paragraph(f'Data source: {summary["data_source"]}', styles["BodyText"]),
        Paragraph(f"Generated at (UTC): {generated_at.isoformat()}", styles["BodyText"]),
        Paragraph(f'Currency: {summary["currency"]}', styles["BodyText"]),
        Spacer(1, 14),
    ]
    table = Table(_rows(summary, generated_at), repeatRows=1, colWidths=[120, 115, 270])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#28364a")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("GRID", (0, 0), (-1, -1), 0.35, colors.HexColor("#ccd3dc")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("FONTSIZE", (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
    ]))
    content.append(table)
    document.build(content)
    filename = f'ameera-business-report-{summary["reporting_period"]["start"]}.pdf'
    return Response(
        content=output.getvalue(),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
