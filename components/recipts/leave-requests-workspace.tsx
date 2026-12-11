"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Download,
  FileImage,
  Loader2,
  Plus,
  RefreshCw,
  XCircle,
} from "lucide-react"

import { useAuth } from "@/components/auth-provider"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "@/components/ui/use-toast"
import {
  canApproveLeaveRequests,
  canReviewLeaveRequests,
  countLeaveDays,
  formatLeaveSessions,
  getLeaveSessionOptions,
  isStoreFrontlineStaff,
  LEAVE_REQUEST_TYPES,
  leaveTypeLabel,
  leaveTypeNeedsSessions,
  leaveTypeNeedsTime,
  summarizeLeaveRequests,
  type LeaveRequestRecord,
  type LeaveRequestStatus,
  type LeaveRequestTypeCode,
} from "@/lib/leave-requests"
import { STORE_BRANCHES } from "@/lib/store-branches"

type StatusFilter = LeaveRequestStatus | "all"
type RangeMode = "week" | "month" | "custom"

const panelClass =
  "overflow-hidden rounded-2xl border border-orange-100 bg-white/90 shadow-sm dark:border-orange-400/20 dark:bg-[#1f1714]/90"
const actionClass =
  "rounded-xl bg-[#ad3e15] font-semibold text-white hover:bg-[#913111] focus-visible:ring-orange-600 dark:bg-orange-400 dark:text-slate-950 dark:hover:bg-orange-300"
const softActionClass =
  "rounded-xl border-orange-200 bg-white text-[#684336] hover:border-orange-400 hover:bg-orange-50 hover:text-[#472317] dark:border-orange-400/25 dark:bg-transparent dark:text-orange-100 dark:hover:bg-orange-400/10"
const filterControlClass =
  "h-11 w-full rounded-xl border-orange-200/80 bg-white focus-visible:ring-orange-600 dark:border-orange-400/25 dark:bg-slate-950"
const chipActiveClass = "rounded-xl bg-[#ad3e15] text-white hover:bg-[#913111] dark:bg-orange-400 dark:text-slate-950"
const chipIdleClass =
  "rounded-xl border-orange-200 bg-transparent text-[#684336] hover:border-orange-400 hover:bg-orange-50 dark:border-orange-400/25 dark:text-orange-100 dark:hover:bg-orange-400/10"
const dialogClass =
  "rounded-2xl border-orange-200 bg-[#fffaf3] dark:border-orange-400/25 dark:bg-[#251b18]"

function toDateInputValue(date: Date) {
  const yyyy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, "0")
  const dd = String(date.getDate()).padStart(2, "0")
  return `${yyyy}-${mm}-${dd}`
}

function startOfWeek(date: Date) {
  const next = new Date(date)
  const day = next.getDay()
  const diff = day === 0 ? -6 : 1 - day
  next.setDate(next.getDate() + diff)
  next.setHours(0, 0, 0, 0)
  return next
}

function endOfWeek(date: Date) {
  const start = startOfWeek(date)
  const end = new Date(start)
  end.setDate(start.getDate() + 6)
  return end
}

function startOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function endOfMonth(date: Date) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 0)
}

function formatDateVi(value?: string) {
  if (!value) return "—"
  const date = new Date(`${value.slice(0, 10)}T00:00:00`)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleDateString("vi-VN")
}

function formatDateTimeVi(value?: string) {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return date.toLocaleString("vi-VN")
}

function statusLabel(status: LeaveRequestStatus) {
  if (status === "approved") return "Đã duyệt"
  if (status === "rejected") return "Từ chối"
  return "Chờ duyệt"
}

function statusBadgeClass(status: LeaveRequestStatus) {
  if (status === "approved") return "bg-emerald-100 text-emerald-900 dark:bg-emerald-400/15 dark:text-emerald-200"
  if (status === "rejected") return "bg-rose-100 text-rose-900 dark:bg-rose-400/15 dark:text-rose-200"
  return "bg-orange-100 text-orange-950 dark:bg-orange-400/20 dark:text-orange-100"
}

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

function downloadLeaveExcel(filename: string, rows: LeaveRequestRecord[]) {
  const headers = [
    "Mã đơn",
    "Mã nhân viên",
    "Nhân viên",
    "Cửa hàng",
    "Từ ngày",
    "Đến ngày",
    "Số ngày",
    "Số buổi",
    "Loại đơn",
    "Mã loại",
    "Vào lúc",
    "Lý do",
    "Trạng thái",
    "Người duyệt",
    "Ghi chú duyệt",
    "Ngày tạo",
    "Ngày duyệt",
  ]
  const bodyRows = rows.map((row) => [
    row.id,
    row.employeeCode ?? "",
    row.employeeName,
    row.storeBranchName,
    row.startDate,
    row.endDate,
    String(countLeaveDays(row.startDate, row.endDate)),
    row.leaveSessions !== undefined ? formatLeaveSessions(row.leaveSessions) : "",
    leaveTypeLabel(row.leaveType),
    row.leaveType,
    row.leaveTime ?? "",
    row.reason,
    statusLabel(row.status),
    row.reviewerName ?? "",
    row.reviewNote ?? "",
    row.createdAt,
    row.reviewedAt ?? "",
  ])

  const summary = summarizeLeaveRequests(rows)
  const summaryRows = [
    ["Tổng đơn", String(summary.total)],
    ["Chờ duyệt", String(summary.pending)],
    ["Đã duyệt", String(summary.approved)],
    ["Từ chối", String(summary.rejected)],
    ["Tổng ngày nghỉ", String(summary.totalLeaveDays)],
  ]

  const sheetXml = (title: string, matrix: string[][]) => `
<Worksheet ss:Name="${escapeXml(title)}">
  <Table>
    ${matrix
      .map(
        (row, rowIndex) => `
    <Row>
      ${row
        .map(
          (cell) =>
            `<Cell${rowIndex === 0 ? ' ss:StyleID="Header"' : ""}><Data ss:Type="String">${escapeXml(cell)}</Data></Cell>`
        )
        .join("")}
    </Row>`
      )
      .join("")}
  </Table>
</Worksheet>`

  const workbook = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
<Styles>
  <Style ss:ID="Header">
    <Font ss:FontName="Arial" ss:Bold="1" ss:Color="#FFFFFF"/>
    <Interior ss:Color="#AD3E15" ss:Pattern="Solid"/>
  </Style>
</Styles>
${sheetXml("Danh sách", [headers, ...bodyRows])}
${sheetXml("Tổng hợp", [["Chỉ số", "Giá trị"], ...summaryRows])}
</Workbook>`

  const blob = new Blob([workbook], { type: "application/vnd.ms-excel;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = url
  anchor.download = filename.endsWith(".xls") ? filename : `${filename}.xls`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}

export default function LeaveRequestsWorkspace() {
  const { user } = useAuth()
  const canReview = canReviewLeaveRequests(user?.role)
  const canApprove = canApproveLeaveRequests(user?.role, user?.department)
  const isFrontlineStaff = isStoreFrontlineStaff(user?.role, user?.department)
  const showPersonalOnly = isFrontlineStaff || !canReview
  const [viewMode, setViewMode] = useState<"mine" | "manage">(showPersonalOnly ? "mine" : "manage")
  const userBranches = useMemo(() => {
    const ids = new Set(user?.storeBranchIds ?? [])
    if (ids.size === 0) return STORE_BRANCHES
    const matched = STORE_BRANCHES.filter((branch) => ids.has(branch.id))
    return matched.length > 0 ? matched : STORE_BRANCHES
  }, [user?.storeBranchIds])

  const [requests, setRequests] = useState<LeaveRequestRecord[]>([])
  const [myAllRequests, setMyAllRequests] = useState<LeaveRequestRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [rangeMode, setRangeMode] = useState<RangeMode>("month")
  const [fromDate, setFromDate] = useState(() => toDateInputValue(startOfMonth(new Date())))
  const [toDate, setToDate] = useState(() => toDateInputValue(endOfMonth(new Date())))
  const [searchQuery, setSearchQuery] = useState("")
  const [createOpen, setCreateOpen] = useState(false)
  const [detail, setDetail] = useState<LeaveRequestRecord | null>(null)
  const [rejectNote, setRejectNote] = useState("")
  const [rejectMode, setRejectMode] = useState(false)

  const [formName, setFormName] = useState(user?.name ?? "")
  const [formEmployeeCode, setFormEmployeeCode] = useState(user?.employeeCode ?? "")
  const [formBranchId, setFormBranchId] = useState<number | "">(userBranches[0]?.id ?? "")
  const [formStart, setFormStart] = useState("")
  const [formEnd, setFormEnd] = useState("")
  const [formLeaveType, setFormLeaveType] = useState<LeaveRequestTypeCode | "">("")
  const [formLeaveTime, setFormLeaveTime] = useState("")
  const [formLeaveSessions, setFormLeaveSessions] = useState<number | "">("")
  const [formReason, setFormReason] = useState("")
  const [formEvidenceFile, setFormEvidenceFile] = useState<File | null>(null)
  const [formEvidencePreview, setFormEvidencePreview] = useState<string | null>(null)
  const formNeedsTime = leaveTypeNeedsTime(formLeaveType)
  const formNeedsSessions = leaveTypeNeedsSessions(formLeaveType)
  const formSessionOptions = useMemo(() => {
    if (!formNeedsSessions || !formStart) return []
    const endDate = formEnd || formStart
    return getLeaveSessionOptions(formStart, endDate)
  }, [formNeedsSessions, formStart, formEnd])

  useEffect(() => {
    if (!formNeedsSessions) {
      setFormLeaveSessions("")
      return
    }
    if (formLeaveSessions !== "" && !formSessionOptions.includes(formLeaveSessions)) {
      setFormLeaveSessions("")
    }
  }, [formNeedsSessions, formSessionOptions, formLeaveSessions])

  useEffect(() => {
    setViewMode(showPersonalOnly ? "mine" : "manage")
  }, [showPersonalOnly])

  useEffect(() => {
    setFormName(user?.name ?? "")
  }, [user?.name])

  useEffect(() => {
    setFormEmployeeCode(user?.employeeCode ?? "")
  }, [user?.employeeCode])

  useEffect(() => {
    if (!formBranchId && userBranches[0]) setFormBranchId(userBranches[0].id)
  }, [formBranchId, userBranches])

  useEffect(() => {
    if (!formEvidenceFile) {
      setFormEvidencePreview(null)
      return
    }
    const url = URL.createObjectURL(formEvidenceFile)
    setFormEvidencePreview(url)
    return () => URL.revokeObjectURL(url)
  }, [formEvidenceFile])

  const applyRangeMode = useCallback((mode: RangeMode) => {
    const now = new Date()
    setRangeMode(mode)
    if (mode === "week") {
      setFromDate(toDateInputValue(startOfWeek(now)))
      setToDate(toDateInputValue(endOfWeek(now)))
      return
    }
    if (mode === "month") {
      setFromDate(toDateInputValue(startOfMonth(now)))
      setToDate(toDateInputValue(endOfMonth(now)))
    }
  }, [])

  const loadRequests = useCallback(async () => {
    setLoading(true)
    try {
      const personalParams = new URLSearchParams({ mine: "1" })
      if (statusFilter !== "all" && (showPersonalOnly || viewMode === "mine")) {
        personalParams.set("status", statusFilter)
      }

      const manageParams = new URLSearchParams()
      if (statusFilter !== "all") manageParams.set("status", statusFilter)
      if (fromDate) manageParams.set("from", fromDate)
      if (toDate) manageParams.set("to", toDate)
      const trimmedSearch = searchQuery.trim()
      if (trimmedSearch) {
        if (/^FB\d+$/i.test(trimmedSearch)) manageParams.set("employeeCode", trimmedSearch.toUpperCase())
        else manageParams.set("q", trimmedSearch)
      }

      const fetches: Array<Promise<Response>> = [
        fetch(`/api/leave-requests?${personalParams.toString()}`, {
          credentials: "include",
          cache: "no-store",
        }),
      ]
      if (canReview && !showPersonalOnly) {
        fetches.push(
          fetch(`/api/leave-requests?${manageParams.toString()}`, {
            credentials: "include",
            cache: "no-store",
          })
        )
      }

      const responses = await Promise.all(fetches)
      const payloads = await Promise.all(
        responses.map(
          (res) =>
            res.json() as Promise<{ ok: boolean; requests?: LeaveRequestRecord[]; message?: string }>
        )
      )
      const personalPayload = payloads[0]
      if (!responses[0]?.ok || !personalPayload?.ok) {
        throw new Error(personalPayload?.message ?? "Không tải được đơn xin nghỉ.")
      }
      setMyAllRequests(personalPayload.requests ?? [])

      if (canReview && !showPersonalOnly) {
        const managePayload = payloads[1]
        if (!responses[1]?.ok || !managePayload?.ok) {
          throw new Error(managePayload?.message ?? "Không tải được đơn xin nghỉ.")
        }
        setRequests(managePayload.requests ?? [])
      } else {
        setRequests(personalPayload.requests ?? [])
      }
    } catch (error) {
      toast({
        title: error instanceof Error ? error.message : "Không tải được đơn xin nghỉ.",
        variant: "destructive",
      })
    } finally {
      setLoading(false)
    }
  }, [canReview, fromDate, searchQuery, showPersonalOnly, statusFilter, toDate, viewMode])

  useEffect(() => {
    void loadRequests()
  }, [loadRequests])

  const summary = useMemo(() => summarizeLeaveRequests(requests), [requests])
  const mySummary = useMemo(() => summarizeLeaveRequests(myAllRequests), [myAllRequests])
  const visibleRequests = showPersonalOnly || viewMode === "mine" ? myAllRequests : requests

  const resetCreateForm = () => {
    setFormName(user?.name ?? "")
    setFormEmployeeCode(user?.employeeCode ?? "")
    setFormBranchId(userBranches[0]?.id ?? "")
    setFormStart("")
    setFormEnd("")
    setFormLeaveType("")
    setFormLeaveTime("")
    setFormLeaveSessions("")
    setFormReason("")
    setFormEvidenceFile(null)
  }

  const handleCreate = async () => {
    const endDate = formNeedsTime ? formStart : formEnd
    if (!formStart || !endDate || !formLeaveType || !formReason.trim()) {
      toast({ title: "Vui lòng điền đủ ngày, loại đơn và lý do.", variant: "destructive" })
      return
    }
    if (formNeedsTime && !formLeaveTime) {
      toast({ title: "Vui lòng chọn giờ vào lúc đi muộn / về sớm.", variant: "destructive" })
      return
    }
    if (formNeedsSessions && formLeaveSessions === "") {
      toast({ title: "Vui lòng chọn số buổi nghỉ phép năm.", variant: "destructive" })
      return
    }
    setSubmitting(true)
    try {
      let evidenceFileId: string | undefined
      let evidenceUrl: string | undefined
      if (formEvidenceFile) {
        const body = new FormData()
        body.append("file", formEvidenceFile)
        const uploadRes = await fetch("/api/leave-requests/upload", {
          method: "POST",
          credentials: "include",
          body,
        })
        const uploadData = (await uploadRes.json()) as {
          ok: boolean
          fileId?: string
          url?: string
          message?: string
        }
        if (!uploadRes.ok || !uploadData.ok) {
          throw new Error(uploadData.message ?? "Upload ảnh thất bại.")
        }
        evidenceFileId = uploadData.fileId
        evidenceUrl = uploadData.url
      }

      const selectedBranch =
        typeof formBranchId === "number"
          ? userBranches.find((branch) => branch.id === formBranchId) ??
            STORE_BRANCHES.find((branch) => branch.id === formBranchId)
          : undefined

      const res = await fetch("/api/leave-requests", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          employeeName: formName.trim() || user?.name,
          employeeCode: formEmployeeCode.trim() || user?.employeeCode || undefined,
          storeBranchId: typeof formBranchId === "number" ? formBranchId : undefined,
          storeBranchName: selectedBranch?.name,
          startDate: formStart,
          endDate,
          leaveType: formLeaveType,
          leaveTime: formNeedsTime ? formLeaveTime : undefined,
          leaveSessions: formNeedsSessions && formLeaveSessions !== "" ? formLeaveSessions : undefined,
          reason: formReason.trim(),
          evidenceFileId,
          evidenceUrl,
        }),
      })
      const data = (await res.json()) as { ok: boolean; message?: string }
      if (!res.ok || !data.ok) throw new Error(data.message ?? "Không tạo được đơn.")

      toast({ title: "Đã gửi đơn xin nghỉ." })
      setCreateOpen(false)
      resetCreateForm()
      await loadRequests()
    } catch (error) {
      toast({
        title: error instanceof Error ? error.message : "Không tạo được đơn.",
        variant: "destructive",
      })
    } finally {
      setSubmitting(false)
    }
  }

  const handleReview = async (action: "approve" | "reject") => {
    if (!detail) return
    if (action === "reject" && !rejectNote.trim()) {
      toast({ title: "Vui lòng nhập lý do từ chối.", variant: "destructive" })
      return
    }
    setReviewing(true)
    try {
      const res = await fetch(`/api/leave-requests/${detail.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          reviewNote: action === "reject" ? rejectNote.trim() : undefined,
        }),
      })
      const data = (await res.json()) as { ok: boolean; request?: LeaveRequestRecord; message?: string }
      if (!res.ok || !data.ok || !data.request) throw new Error(data.message ?? "Không duyệt được đơn.")
      toast({ title: action === "approve" ? "Đã duyệt đơn." : "Đã từ chối đơn." })
      setDetail(data.request)
      setRejectMode(false)
      setRejectNote("")
      await loadRequests()
    } catch (error) {
      toast({
        title: error instanceof Error ? error.message : "Không duyệt được đơn.",
        variant: "destructive",
      })
    } finally {
      setReviewing(false)
    }
  }

  const activeSummary = showPersonalOnly || viewMode === "mine" ? mySummary : summary

  return (
    <div className="space-y-5">
      <section className={`${panelClass} p-4 sm:p-5`}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <Badge className="rounded-full bg-orange-200/80 text-orange-950 hover:bg-orange-200 dark:bg-orange-400/20 dark:text-orange-100">
              {showPersonalOnly ? "Dành cho nhân viên cửa hàng" : "Quản lý vận hành cửa hàng"}
            </Badge>
            <h2 className="mt-3 text-2xl font-bold tracking-tight text-[#472317] dark:text-orange-50">
              {showPersonalOnly ? "Đơn xin nghỉ của tôi" : "Quản lý đơn xin nghỉ"}
            </h2>
            <p className="mt-1 max-w-2xl text-sm text-[#684336] dark:text-orange-100/75">
              {showPersonalOnly
                ? "Tạo và theo dõi đơn xin nghỉ của bạn. Họ tên và cửa hàng lấy tự động từ tài khoản Face Wash Fox."
                : "Nhân viên gửi đơn nghỉ phép; admin và quản lý duyệt / từ chối, xuất báo cáo theo tuần, tháng hoặc khoảng ngày."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className={softActionClass} onClick={() => void loadRequests()} disabled={loading}>
              <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Làm mới
            </Button>
            <Button className={actionClass} onClick={() => setCreateOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />
              Tạo đơn xin nghỉ
            </Button>
          </div>
        </div>

        {canReview && !showPersonalOnly && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-orange-100 pt-4 dark:border-orange-400/15">
            <Button
              size="sm"
              variant={viewMode === "mine" ? "default" : "outline"}
              className={viewMode === "mine" ? chipActiveClass : softActionClass}
              onClick={() => setViewMode("mine")}
            >
              Đơn của tôi ({myAllRequests.length})
            </Button>
            <Button
              size="sm"
              variant={viewMode === "manage" ? "default" : "outline"}
              className={viewMode === "manage" ? chipActiveClass : softActionClass}
              onClick={() => setViewMode("manage")}
            >
              Duyệt đơn ({summary.pending} chờ duyệt)
            </Button>
          </div>
        )}
      </section>

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Tổng đơn", value: activeSummary.total, tone: "text-[#472317] dark:text-orange-50" },
          { label: "Chờ duyệt", value: activeSummary.pending, tone: "text-[#ad3e15] dark:text-orange-300" },
          { label: "Đã duyệt", value: activeSummary.approved, tone: "text-emerald-700 dark:text-emerald-300" },
          { label: "Từ chối", value: activeSummary.rejected, tone: "text-rose-700 dark:text-rose-300" },
        ].map((item) => (
          <Card key={item.label} className={panelClass}>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-[#684336] dark:text-orange-100/70">{item.label}</CardTitle>
            </CardHeader>
            <CardContent className={`text-3xl font-bold tabular-nums ${item.tone}`}>{item.value}</CardContent>
          </Card>
        ))}
      </div>

      {!showPersonalOnly && viewMode === "manage" && (
        <Card className={panelClass}>
          <CardContent className="space-y-4 p-4 sm:p-5">
            <div className="grid gap-3 lg:grid-cols-[1fr_auto]">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["week", "Theo tuần"],
                    ["month", "Theo tháng"],
                    ["custom", "Khoảng ngày"],
                  ] as const
                ).map(([mode, label]) => (
                  <Button
                    key={mode}
                    size="sm"
                    variant={rangeMode === mode ? "default" : "outline"}
                    className={rangeMode === mode ? chipActiveClass : chipIdleClass}
                    onClick={() => applyRangeMode(mode)}
                  >
                    <CalendarDays className="mr-1.5 h-3.5 w-3.5" />
                    {label}
                  </Button>
                ))}
              </div>
              <Button
                size="sm"
                variant="outline"
                className={softActionClass}
                disabled={visibleRequests.length === 0}
                onClick={() =>
                  downloadLeaveExcel(
                    `don-xin-nghi_${fromDate || "all"}_${toDate || "all"}`,
                    visibleRequests
                  )
                }
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Export danh sách & tổng hợp
              </Button>
            </div>

            <div className="grid gap-3 md:grid-cols-4">
              <div className="space-y-1.5">
                <Label className="text-[#684336] dark:text-orange-100/80">Từ ngày</Label>
                <Input
                  className={filterControlClass}
                  type="date"
                  value={fromDate}
                  onChange={(event) => {
                    setRangeMode("custom")
                    setFromDate(event.target.value)
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[#684336] dark:text-orange-100/80">Đến ngày</Label>
                <Input
                  className={filterControlClass}
                  type="date"
                  value={toDate}
                  onChange={(event) => {
                    setRangeMode("custom")
                    setToDate(event.target.value)
                  }}
                />
              </div>
              <div className="space-y-1.5 md:col-span-2">
                <Label className="text-[#684336] dark:text-orange-100/80">Tra cứu mã NV / tên</Label>
                <Input
                  className={filterControlClass}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="VD: FB003 hoặc Nguyễn Văn A"
                />
              </div>
              <div className="space-y-1.5 md:col-span-4">
                <Label className="text-[#684336] dark:text-orange-100/80">Trạng thái</Label>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["all", "Tất cả"],
                      ["pending", "Chờ duyệt"],
                      ["approved", "Đã duyệt"],
                      ["rejected", "Từ chối"],
                    ] as const
                  ).map(([value, label]) => (
                    <Button
                      key={value}
                      size="sm"
                      variant={statusFilter === value ? "default" : "outline"}
                      className={statusFilter === value ? chipActiveClass : chipIdleClass}
                      onClick={() => setStatusFilter(value)}
                    >
                      {label}
                      {value === "pending" ? ` (${summary.pending})` : ""}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {(showPersonalOnly || viewMode === "mine") && (
        <Card className={panelClass}>
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["all", "Tất cả"],
                  ["pending", "Chờ duyệt"],
                  ["approved", "Đã duyệt"],
                  ["rejected", "Từ chối"],
                ] as const
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="sm"
                  variant={statusFilter === value ? "default" : "outline"}
                  className={statusFilter === value ? chipActiveClass : chipIdleClass}
                  onClick={() => setStatusFilter(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
            <Button
              size="sm"
              variant="outline"
              className={softActionClass}
              disabled={visibleRequests.length === 0}
              onClick={() => downloadLeaveExcel("don-xin-nghi-cua-toi", visibleRequests)}
            >
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Export đơn của tôi
            </Button>
          </CardContent>
        </Card>
      )}

      <Card className={panelClass}>
        <CardHeader className="border-b border-orange-100 dark:border-orange-400/15">
          <CardTitle className="flex items-center gap-2 text-base text-[#472317] dark:text-orange-50">
            <span className="rounded-xl bg-orange-100 p-2 text-[#ad3e15] dark:bg-orange-400/15 dark:text-orange-200">
              <ClipboardList className="h-4 w-4" />
            </span>
            {showPersonalOnly || viewMode === "mine" ? "Đơn xin nghỉ của tôi" : "Danh sách đơn xin nghỉ"}
            <Badge className="rounded-full bg-orange-100 text-orange-950 hover:bg-orange-100 dark:bg-orange-400/20 dark:text-orange-100">
              {visibleRequests.length}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="flex items-center justify-center gap-2 px-4 py-16 text-sm text-[#684336] dark:text-orange-100/70">
              <Loader2 className="h-4 w-4 animate-spin text-[#ad3e15]" />
              Đang tải...
            </div>
          ) : visibleRequests.length === 0 ? (
            <div className="px-4 py-16 text-center text-sm text-[#684336] dark:text-orange-100/70">
              Chưa có đơn xin nghỉ trong khoảng đã chọn.
            </div>
          ) : (
            <div className="divide-y divide-orange-100 dark:divide-orange-400/10">
              {visibleRequests.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className="flex w-full flex-col gap-2 px-4 py-4 text-left transition hover:bg-[#fff4e6] dark:hover:bg-orange-400/10 sm:flex-row sm:items-center sm:justify-between"
                  onClick={() => {
                    setDetail(row)
                    setRejectMode(false)
                    setRejectNote("")
                  }}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-[#472317] dark:text-orange-50">
                        {row.employeeName}
                        {row.employeeCode ? (
                          <span className="ml-2 text-xs font-semibold text-[#ad3e15] dark:text-orange-300">
                            {row.employeeCode}
                          </span>
                        ) : null}
                      </p>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusBadgeClass(row.status)}`}>
                        {statusLabel(row.status)}
                      </span>
                      <span className="rounded-full bg-[#fff0da] px-2 py-0.5 text-xs font-semibold text-[#ad3e15] dark:bg-orange-400/15 dark:text-orange-200">
                        {row.leaveType}
                      </span>
                    </div>
                    <p className="text-sm text-[#684336] dark:text-orange-100/80">{row.storeBranchName}</p>
                    <p className="text-xs text-[#8a6556] dark:text-orange-100/60">
                      {leaveTypeNeedsTime(row.leaveType)
                        ? `${formatDateVi(row.startDate)}${row.leaveTime ? ` · ${row.leaveTime}` : ""}`
                        : `${formatDateVi(row.startDate)} → ${formatDateVi(row.endDate)} · ${
                            leaveTypeNeedsSessions(row.leaveType) && row.leaveSessions !== undefined
                              ? `${formatLeaveSessions(row.leaveSessions)} buổi`
                              : `${countLeaveDays(row.startDate, row.endDate)} ngày`
                          }`}{" "}
                      · {leaveTypeLabel(row.leaveType)}
                    </p>
                    <p className="line-clamp-1 text-sm text-[#684336] dark:text-orange-100/70">{row.reason}</p>
                  </div>
                  <div className="text-xs text-[#8a6556] sm:text-right dark:text-orange-100/55">
                    Tạo: {formatDateTimeVi(row.createdAt)}
                    <div className="mt-1 font-semibold text-[#ad3e15] dark:text-orange-300">Xem chi tiết</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className={`${dialogClass} max-h-[90vh] overflow-y-auto sm:max-w-lg`}>
          <DialogHeader>
            <DialogTitle className="text-[#472317] dark:text-orange-50">Tạo đơn xin nghỉ</DialogTitle>
            <DialogDescription className="text-[#684336] dark:text-orange-100/70">
              Điền thông tin nghỉ phép Face Wash Fox. Có thể kèm ảnh bằng chứng nếu cần.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-[#684336] dark:text-orange-100/80">Họ tên</Label>
                <Input
                  value={formName}
                  onChange={(event) => setFormName(event.target.value)}
                  placeholder="Họ và tên"
                  readOnly={isFrontlineStaff}
                  className={`${filterControlClass} ${isFrontlineStaff ? "bg-[#fff4e6] dark:bg-orange-400/10" : ""}`}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-[#684336] dark:text-orange-100/80">Mã nhân viên</Label>
                <Input
                  value={formEmployeeCode}
                  onChange={(event) => setFormEmployeeCode(event.target.value.toUpperCase())}
                  placeholder="VD: FB003"
                  className={filterControlClass}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[#684336] dark:text-orange-100/80">Cửa hàng</Label>
              <select
                className={`${filterControlClass} px-3 text-sm disabled:opacity-80`}
                value={formBranchId}
                disabled={isFrontlineStaff && userBranches.length === 1}
                onChange={(event) => setFormBranchId(event.target.value ? Number(event.target.value) : "")}
              >
                <option value="">Chọn cửa hàng</option>
                {userBranches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name} ({branch.city})
                  </option>
                ))}
              </select>
            </div>
            <div className={`grid gap-3 ${formNeedsTime ? "" : "sm:grid-cols-2"}`}>
              <div className="space-y-1.5">
                <Label className="text-[#684336] dark:text-orange-100/80">Ngày</Label>
                <Input
                  className={filterControlClass}
                  type="date"
                  value={formStart}
                  onChange={(event) => {
                    const value = event.target.value
                    setFormStart(value)
                    if (formNeedsTime) setFormEnd(value)
                  }}
                />
              </div>
              {!formNeedsTime && (
                <div className="space-y-1.5">
                  <Label className="text-[#684336] dark:text-orange-100/80">Đến ngày</Label>
                  <Input className={filterControlClass} type="date" value={formEnd} onChange={(event) => setFormEnd(event.target.value)} />
                </div>
              )}
            </div>
            <div className="space-y-2">
              <Label className="text-[#684336] dark:text-orange-100/80">Loại đơn</Label>
              <div className="flex flex-wrap gap-1.5">
                {LEAVE_REQUEST_TYPES.map((item) => {
                  const selected = formLeaveType === item.code
                  return (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => {
                        setFormLeaveType(item.code)
                        if (leaveTypeNeedsTime(item.code)) {
                          setFormEnd(formStart)
                        } else {
                          setFormLeaveTime("")
                        }
                        if (!leaveTypeNeedsSessions(item.code)) {
                          setFormLeaveSessions("")
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${
                        selected
                          ? "border-[#ad3e15] bg-[#ad3e15] text-white dark:border-orange-400 dark:bg-orange-500 dark:text-[#1f1714]"
                          : "border-orange-200/90 bg-[#fff8f0] text-[#684336] hover:border-[#ad3e15]/50 hover:text-[#ad3e15] dark:border-orange-400/25 dark:bg-orange-400/10 dark:text-orange-100/85 dark:hover:border-orange-400/50"
                      }`}
                    >
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${
                          selected
                            ? "bg-white/20 text-white dark:bg-[#1f1714]/15 dark:text-[#1f1714]"
                            : "bg-white text-[#ad3e15] dark:bg-orange-400/20 dark:text-orange-200"
                        }`}
                      >
                        {item.code}
                      </span>
                      {item.label}
                    </button>
                  )
                })}
              </div>
              {formNeedsTime && (
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 text-sm text-[#684336] dark:text-orange-100/80">Vào lúc</Label>
                  <Input
                    className={`${filterControlClass} max-w-[9.5rem]`}
                    type="time"
                    value={formLeaveTime}
                    onChange={(event) => setFormLeaveTime(event.target.value)}
                  />
                </div>
              )}
              {formNeedsSessions && (
                <div className="space-y-1.5">
                  <Label className="text-[#684336] dark:text-orange-100/80">Số buổi</Label>
                  {formSessionOptions.length === 0 ? (
                    <p className="text-xs text-[#8a6556] dark:text-orange-100/60">
                      Chọn ngày nghỉ để hiện lựa chọn số buổi (0.5 / 1, 1.5 / 2, …).
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {formSessionOptions.map((option) => {
                        const selected = formLeaveSessions === option
                        return (
                          <button
                            key={option}
                            type="button"
                            onClick={() => setFormLeaveSessions(option)}
                            className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                              selected
                                ? "border-[#ad3e15] bg-[#ad3e15] text-white dark:border-orange-400 dark:bg-orange-500 dark:text-[#1f1714]"
                                : "border-orange-200/90 bg-[#fff8f0] text-[#684336] hover:border-[#ad3e15]/50 hover:text-[#ad3e15] dark:border-orange-400/25 dark:bg-orange-400/10 dark:text-orange-100/85"
                            }`}
                          >
                            {formatLeaveSessions(option)} buổi
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label className="text-[#684336] dark:text-orange-100/80">Lý do</Label>
              <Textarea
                className="rounded-xl border-orange-200/80 focus-visible:ring-orange-600 dark:border-orange-400/25"
                value={formReason}
                onChange={(event) => setFormReason(event.target.value)}
                placeholder="Nhập lý do xin nghỉ..."
                rows={4}
              />
            </div>
            <div className="space-y-1.5">
              <Label className="text-[#684336] dark:text-orange-100/80">Ảnh bằng chứng (tuỳ chọn)</Label>
              <Input
                className={filterControlClass}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(event) => setFormEvidenceFile(event.target.files?.[0] ?? null)}
              />
              {formEvidencePreview && (
                <div className="overflow-hidden rounded-xl border border-orange-200 dark:border-orange-400/25">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={formEvidencePreview} alt="Evidence preview" className="max-h-48 w-full object-contain bg-white" />
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" className={softActionClass} onClick={() => setCreateOpen(false)} disabled={submitting}>
              Huỷ
            </Button>
            <Button className={actionClass} onClick={() => void handleCreate()} disabled={submitting}>
              {submitting ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
              Gửi đơn
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(detail)}
        onOpenChange={(open) => {
          if (!open) {
            setDetail(null)
            setRejectMode(false)
            setRejectNote("")
          }
        }}
      >
        <DialogContent className={`${dialogClass} max-h-[90vh] overflow-y-auto sm:max-w-lg`}>
          {detail && (
            <>
              <DialogHeader>
                <DialogTitle className="text-[#472317] dark:text-orange-50">Chi tiết đơn xin nghỉ</DialogTitle>
                <DialogDescription className="text-[#684336] dark:text-orange-100/70">
                  {detail.employeeName} · {detail.storeBranchName}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 py-2 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusBadgeClass(detail.status)}`}>
                    {statusLabel(detail.status)}
                  </span>
                  <span className="rounded-full bg-orange-100 px-2.5 py-1 text-xs font-semibold text-[#ad3e15] dark:bg-orange-400/15 dark:text-orange-200">
                    {leaveTypeLabel(detail.leaveType)}
                  </span>
                  {!leaveTypeNeedsTime(detail.leaveType) && (
                    <span className="text-[#684336] dark:text-orange-100/70">
                      {leaveTypeNeedsSessions(detail.leaveType) && detail.leaveSessions !== undefined
                        ? `${formatLeaveSessions(detail.leaveSessions)} buổi`
                        : `${countLeaveDays(detail.startDate, detail.endDate)} ngày nghỉ`}
                    </span>
                  )}
                </div>
                <div className="grid gap-2 rounded-2xl border border-orange-100 bg-[#fff4e6] p-3 dark:border-orange-400/15 dark:bg-orange-400/10">
                  <p>
                    <span className="text-[#8a6556] dark:text-orange-100/60">Họ tên:</span>{" "}
                    <span className="font-medium text-[#472317] dark:text-orange-50">{detail.employeeName}</span>
                  </p>
                  <p>
                    <span className="text-[#8a6556] dark:text-orange-100/60">Mã nhân viên:</span>{" "}
                    <span className="font-medium text-[#472317] dark:text-orange-50">
                      {detail.employeeCode || "—"}
                    </span>
                  </p>
                  <p>
                    <span className="text-[#8a6556] dark:text-orange-100/60">Cửa hàng:</span>{" "}
                    <span className="font-medium text-[#472317] dark:text-orange-50">{detail.storeBranchName}</span>
                  </p>
                  <p>
                    <span className="text-[#8a6556] dark:text-orange-100/60">Ngày:</span>{" "}
                    <span className="font-medium text-[#472317] dark:text-orange-50">
                      {leaveTypeNeedsTime(detail.leaveType)
                        ? formatDateVi(detail.startDate)
                        : `${formatDateVi(detail.startDate)} → ${formatDateVi(detail.endDate)}`}
                    </span>
                  </p>
                  <p>
                    <span className="text-[#8a6556] dark:text-orange-100/60">Loại đơn:</span>{" "}
                    <span className="font-medium text-[#472317] dark:text-orange-50">
                      {leaveTypeLabel(detail.leaveType)}
                    </span>
                  </p>
                  {detail.leaveTime && (
                    <p>
                      <span className="text-[#8a6556] dark:text-orange-100/60">Vào lúc:</span>{" "}
                      <span className="font-medium text-[#472317] dark:text-orange-50">{detail.leaveTime}</span>
                    </p>
                  )}
                  {detail.leaveSessions !== undefined && (
                    <p>
                      <span className="text-[#8a6556] dark:text-orange-100/60">Số buổi:</span>{" "}
                      <span className="font-medium text-[#472317] dark:text-orange-50">
                        {formatLeaveSessions(detail.leaveSessions)}
                      </span>
                    </p>
                  )}
                  <p>
                    <span className="text-[#8a6556] dark:text-orange-100/60">Lý do:</span>{" "}
                    <span className="font-medium text-[#472317] dark:text-orange-50">{detail.reason}</span>
                  </p>
                  <p>
                    <span className="text-[#8a6556] dark:text-orange-100/60">Ngày tạo:</span> {formatDateTimeVi(detail.createdAt)}
                  </p>
                  {detail.reviewedAt && (
                    <p>
                      <span className="text-[#8a6556] dark:text-orange-100/60">Duyệt bởi:</span> {detail.reviewerName ?? "—"} ·{" "}
                      {formatDateTimeVi(detail.reviewedAt)}
                    </p>
                  )}
                  {detail.reviewNote && (
                    <p>
                      <span className="text-[#8a6556] dark:text-orange-100/60">Ghi chú:</span> {detail.reviewNote}
                    </p>
                  )}
                </div>
                {detail.evidenceUrl && (
                  <div className="space-y-2">
                    <p className="flex items-center gap-1.5 font-medium text-[#472317] dark:text-orange-100">
                      <FileImage className="h-4 w-4 text-[#ad3e15]" />
                      Ảnh bằng chứng
                    </p>
                    <a
                      href={detail.evidenceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block overflow-hidden rounded-xl border border-orange-200 dark:border-orange-400/25"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={detail.evidenceUrl} alt="Leave evidence" className="max-h-64 w-full object-contain bg-white" />
                    </a>
                  </div>
                )}
                {canApprove && detail.status === "pending" && rejectMode && (
                  <div className="space-y-1.5">
                    <Label className="text-[#684336] dark:text-orange-100/80">Lý do từ chối</Label>
                    <Textarea
                      className="rounded-xl border-orange-200/80 focus-visible:ring-orange-600 dark:border-orange-400/25"
                      value={rejectNote}
                      onChange={(event) => setRejectNote(event.target.value)}
                      placeholder="Nhập lý do từ chối đơn..."
                      rows={3}
                    />
                  </div>
                )}
              </div>
              {canApprove && detail.status === "pending" && (
                <DialogFooter className="gap-2 sm:justify-between">
                  {!rejectMode ? (
                    <>
                      <Button
                        variant="outline"
                        className="rounded-xl border-rose-200 bg-transparent text-rose-700 hover:bg-rose-50 dark:border-rose-400/30 dark:text-rose-300"
                        disabled={reviewing}
                        onClick={() => setRejectMode(true)}
                      >
                        <XCircle className="mr-2 h-4 w-4" />
                        Từ chối
                      </Button>
                      <Button className={actionClass} disabled={reviewing} onClick={() => void handleReview("approve")}>
                        {reviewing ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="mr-2 h-4 w-4" />
                        )}
                        Duyệt đơn
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="outline"
                        className={softActionClass}
                        disabled={reviewing}
                        onClick={() => {
                          setRejectMode(false)
                          setRejectNote("")
                        }}
                      >
                        Quay lại
                      </Button>
                      <Button
                        variant="destructive"
                        className="rounded-xl"
                        disabled={reviewing}
                        onClick={() => void handleReview("reject")}
                      >
                        {reviewing ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <XCircle className="mr-2 h-4 w-4" />
                        )}
                        Xác nhận từ chối
                      </Button>
                    </>
                  )}
                </DialogFooter>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
