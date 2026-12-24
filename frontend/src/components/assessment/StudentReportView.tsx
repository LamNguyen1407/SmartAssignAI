import type { ReactNode } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { violationText } from "@/const/self-check-labels";
import type { OutcomeRow, StudentReport } from "@/interface/assessment.interface";
import { NOT_ENOUGH_EVIDENCE, formatAttainment, studentPartialReadText } from "@/lib/assessment";
import { formatDateTime } from "@/lib/date";
import { citationsByFile, criterionScoreText } from "@/lib/studentReport";
import { CodeExcerpt } from "./CodeExcerpt";
import { EvidenceItem } from "./EvidenceItem";

interface StudentReportViewProps {
  submissionId: string;
  // In the order of the submission: the position is the index of the file route (H4).
  files: { name: string }[];
  report: StudentReport;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{title}</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function MetBadge({ met }: { met: boolean | null }) {
  if (met === null) return <Badge variant="outline">{NOT_ENOUGH_EVIDENCE}</Badge>;
  return <Badge variant={met ? "secondary" : "destructive"}>{met ? "Đạt" : "Chưa đạt"}</Badge>;
}

const LEVELS: { level: OutcomeRow["level"]; label: string }[] = [
  { level: "assignment", label: "Đề" },
  { level: "course", label: "Môn" },
];

function OutcomeTable({ outcomes }: { outcomes: OutcomeRow[] }) {
  const rows = LEVELS.flatMap(({ level, label }) =>
    outcomes.filter((o) => o.level === level).map((o) => ({ ...o, label })),
  );
  return (
    <div className="overflow-x-auto">
      <table aria-label="Chuẩn đầu ra" className="w-full min-w-xl text-left text-sm">
        <thead className="text-muted-foreground">
          <tr>
            {/* The description is last: on a phone the results must show without scrolling. */}
            {["Cấp", "Mã", "Mức đạt", "Kết quả", "Mô tả"].map((title) => (
              <th key={title} scope="col" className="py-2 pr-4 font-medium whitespace-nowrap">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((o) => (
            <tr key={`${o.level}:${o.code}`} className="border-t align-top">
              <td className="py-2 pr-4">{o.label}</td>
              <td className="py-2 pr-4 font-medium whitespace-nowrap">{o.code}</td>
              <td className="py-2 pr-4 tabular-nums">
                {o.attainment === null ? "—" : formatAttainment(o.attainment)}
              </td>
              <td className="py-2 pr-4">
                <MetBadge met={o.met} />
              </td>
              <td className="py-2 break-words">{o.description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CriterionCard({
  criterion,
  submissionId,
  files,
}: {
  criterion: StudentReport["criteria"][number];
  submissionId: string;
  files: { name: string }[];
}) {
  const cited = Object.entries(citationsByFile(criterion.evidence)).flatMap(([name, lines]) => {
    const index = files.findIndex((f) => f.name === name);
    return index === -1 ? [] : [{ name, lines, index }];
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="min-w-0 leading-snug break-words">
          <h3>{criterion.title}</h3>
        </CardTitle>
        <CardAction>
          <Badge variant="outline">{criterionScoreText(criterion.score)}</Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {criterion.comment !== null && (
          <div className="flex flex-col gap-1">
            <h4 className="font-medium">Nhận xét</h4>
            <p className="break-words whitespace-pre-wrap">{criterion.comment}</p>
          </div>
        )}
        {criterion.evidence.length > 0 && (
          <div className="flex flex-col gap-1">
            <h4 className="font-medium">Bằng chứng</h4>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {criterion.evidence.map((e, i) => (
                <EvidenceItem key={i} evidence={e} />
              ))}
            </ul>
          </div>
        )}
        {cited.map(({ name, lines, index }) => (
          <CodeExcerpt
            key={name}
            submissionId={submissionId}
            fileIndex={index}
            fileName={name}
            lines={lines}
          />
        ))}
      </CardContent>
    </Card>
  );
}

// Comments and suggestions come from a model or a lecturer who read student code:
// plain text only. There is no total score anywhere (D26).
export function StudentReportView({ submissionId, files, report }: StudentReportViewProps) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Công bố lúc{" "}
        <time dateTime={report.releasedAt}>{formatDateTime(report.releasedAt)}</time>
      </p>
      <Section title="Biên dịch">
        <Badge variant={report.compileOk ? "secondary" : "destructive"}>
          {report.compileOk ? "Thành công" : "Không thành công"}
        </Badge>
      </Section>
      {report.ruleViolations.length > 0 && (
        <Section title="Quy định vi phạm">
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {report.ruleViolations.map((v, i) => (
              <li key={i} className="break-words">
                {violationText(v)}
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Chuẩn đầu ra">
        <OutcomeTable outcomes={report.outcomes} />
      </Section>
      <h2 className="font-semibold">Tiêu chí</h2>
      {report.aiCoverage && (
        <Alert>
          <AlertDescription>
            {studentPartialReadText(report.aiCoverage.linesSent, report.aiCoverage.linesTotal)}
          </AlertDescription>
        </Alert>
      )}
      {report.criteria.map((c) => (
        <CriterionCard key={c.code} criterion={c} submissionId={submissionId} files={files} />
      ))}
      {report.suggestions.length > 0 && (
        <Section title="Gợi ý cải tiến">
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm">
            {report.suggestions.map((s, i) => (
              <li key={i} className="break-words whitespace-pre-wrap">
                {s}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}
