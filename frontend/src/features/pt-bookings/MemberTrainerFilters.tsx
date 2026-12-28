// Tầng giao diện: bộ lọc chọn hội viên và PT cho trang hỗ trợ buổi PT.
import { useEffect, useState } from 'react';
import { membersApi, type MemberListItem } from '../members/members.api';
import { attendanceApi, type AttendancePage } from '../trainer-attendance/attendance.api';

// Hai ô chọn hội viên và PT; chỉ tải danh sách khi người dùng mở ra.
export function MemberTrainerFilters({
  memberId,
  trainerId,
  onMember,
  onTrainer,
}: {
  memberId: string;
  trainerId: string;
  onMember: (id: string) => void;
  onTrainer: (id: string) => void;
}) {
  const [opened, setOpened] = useState(Boolean(memberId || trainerId));
  const [trainerRevision, setTrainerRevision] = useState(0);
  const [trainers, setTrainers] = useState<AttendancePage["trainers"]>();
  const [trainerError, setTrainerError] = useState("");
  const [input, setInput] = useState("");
  const [memberQuery, setMemberQuery] = useState<{ q: string }>();
  const [members, setMembers] = useState<MemberListItem[]>();
  const [memberError, setMemberError] = useState("");
  const [selectedMember, setSelectedMember] = useState<MemberListItem>();

  useEffect(() => {
    if (!opened) return;
    const controller = new AbortController();
    setTrainerError("");
    attendanceApi
      .list(
        { fromDate: "", toDate: "", trainerId: "", page: 1, limit: 1 },
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setTrainers(result.trainers);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setTrainerError(
            error instanceof Error
              ? error.message
              : "Không tải được danh sách PT.",
          );
      });
    return () => controller.abort();
  }, [opened, trainerRevision]);

  useEffect(() => {
    if (!memberQuery) return;
    const controller = new AbortController();
    setMembers(undefined);
    setMemberError("");
    membersApi
      .list({ q: memberQuery.q, page: 1, limit: 20 }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setMembers(result.items);
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setMemberError(
            error instanceof Error ? error.message : "Không tìm được hội viên.",
          );
      });
    return () => controller.abort();
  }, [memberQuery]);

  return (
    <details
      open={opened}
      onToggle={(event) => setOpened(event.currentTarget.open)}
    >
      <summary>Lọc theo hội viên hoặc PT</summary>
      <label>
        Tìm hội viên theo mã, tên hoặc số điện thoại
        <input
          type="search"
          maxLength={120}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              if (input.trim()) setMemberQuery({ q: input.trim() });
            }
          }}
        />
      </label>
      <button
        type="button"
        disabled={!input.trim()}
        onClick={() => setMemberQuery({ q: input.trim() })}
      >
        Tìm hội viên
      </button>
      {memberError ? (
        <p role="alert">{memberError}</p>
      ) : memberQuery && !members ? (
        <p role="status">Đang tìm hội viên…</p>
      ) : members?.length === 0 ? (
        <p>Không tìm thấy hội viên phù hợp.</p>
      ) : null}
      <label>
        Hội viên
        <select
          value={memberId}
          onChange={(event) => {
            const id = event.target.value;
            setSelectedMember(
              members?.find((member) => member.id === id) ??
                (selectedMember?.id === id ? selectedMember : undefined),
            );
            onMember(id);
          }}
        >
          <option value="">Tất cả hội viên</option>
          {memberId && !members?.some((member) => member.id === memberId) && (
            <option value={memberId}>
              {selectedMember?.id === memberId
                ? `${selectedMember.memberCode} · ${selectedMember.fullName}`
                : memberId}
            </option>
          )}
          {members?.map((member) => (
            <option key={member.id} value={member.id}>
              {member.memberCode} · {member.fullName}
            </option>
          ))}
        </select>
      </label>
      <label>
        Huấn luyện viên
        <select
          value={trainerId}
          onChange={(event) => onTrainer(event.target.value)}
        >
          <option value="">Tất cả PT</option>
          {trainerId &&
            !trainers?.some((trainer) => trainer.id === trainerId) && (
              <option value={trainerId}>{trainerId}</option>
            )}
          {trainers?.map((trainer) => (
            <option key={trainer.id} value={trainer.id}>
              {trainer.displayName ?? trainer.id}
            </option>
          ))}
        </select>
      </label>
      {opened && !trainers && !trainerError && (
        <p role="status">Đang tải danh sách PT…</p>
      )}
      {trainerError && (
        <p role="alert">
          {trainerError}{" "}
          <button
            type="button"
            onClick={() => setTrainerRevision((value) => value + 1)}
          >
            Tải lại danh sách PT
          </button>
        </p>
      )}
    </details>
  );
}
