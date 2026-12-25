"use client";

import { PlusOutlined } from "@ant-design/icons";
import { Button, Card, Select, Typography } from "antd";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { STACKED_HEADER } from "@/components/dashboard/card-header";
import { AssignmentTable } from "@/components/dashboard/assignment/AssignmentTable";
import { CreateAssignmentModal } from "@/components/dashboard/assignment/CreateAssignmentModal";
import type { Course } from "@/interface/course.interface";
import { assignmentsQueryOptions } from "@/services/assignment.keys";
import { fetchCourses } from "@/services/course.service";

export default function AssignmentListPage() {
  const [courseId, setCourseId] = useState<string | undefined>();
  const [creating, setCreating] = useState(false);

  const courses = useQuery<Course[]>({
    queryKey: ["courses"],
    queryFn: () => fetchCourses(),
  });
  const assignments = useQuery(assignmentsQueryOptions(courseId ? { courseId } : undefined));

  return (
    <Card
      classNames={STACKED_HEADER}
      title={<Typography.Title level={4} className="!m-0">Bài tập lớn</Typography.Title>}
      extra={
        <div className="flex flex-wrap items-center gap-3">
          <Select
            allowClear
            aria-label="Lọc theo môn học"
            placeholder="Lọc theo môn học"
            className="!w-56"
            value={courseId}
            onChange={setCourseId}
            loading={courses.isLoading}
            options={(courses.data ?? []).map((c) => ({ value: c._id, label: c.name }))}
          />
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>
            Tạo bài tập lớn
          </Button>
        </div>
      }
    >
      <AssignmentTable query={assignments} />
      <CreateAssignmentModal open={creating} onClose={() => setCreating(false)} />
    </Card>
  );
}
