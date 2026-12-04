"use client"

import Image from "next/image"
import { useState } from "react"
import { Flower2, Gift, Users } from "lucide-react"

import { useAuth } from "@/components/auth-provider"
import { canViewCommissions } from "@/lib/auth"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"

const technicians = [
    { id: "KTV-01", name: "Nguyễn Minh Anh", branch: "Cửa hàng A" },
    { id: "KTV-02", name: "Trần Khánh Linh", branch: "Cửa hàng A" },
    { id: "KTV-03", name: "Lê Thảo Vy", branch: "Cửa hàng B" },
]
const branches = [...new Set(technicians.map((technician) => technician.branch))]
const pointOptions = [5, 10, 15, 20] as const

type Award = {
    serviceVisitId: string
    technician: (typeof technicians)[number]
    points: (typeof pointOptions)[number]
    receivedAt: string
}

const sampleAwards: Award[] = [
    { serviceVisitId: "DV-0005", technician: technicians[0], points: 20, receivedAt: "2026-12-03T10:15:00+07:00" },
    { serviceVisitId: "DV-0004", technician: technicians[2], points: 15, receivedAt: "2026-12-03T09:30:00+07:00" },
    { serviceVisitId: "DV-0003", technician: technicians[1], points: 10, receivedAt: "2026-12-02T16:20:00+07:00" },
    { serviceVisitId: "DV-0002", technician: technicians[0], points: 15, receivedAt: "2026-12-02T15:05:00+07:00" },
    { serviceVisitId: "DV-0001", technician: technicians[2], points: 5, receivedAt: "2026-12-01T11:00:00+07:00" },
]

const demoVisitId = "DV-0006"
const demoTechnician = technicians[1]
const dateFormat = new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", timeZone: "Asia/Ho_Chi_Minh",
})
const dayFormat = new Intl.DateTimeFormat("sv-SE", {
    year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Ho_Chi_Minh",
})
const filterControlClass = "h-11 w-full rounded-xl border-orange-200/80 bg-white focus-visible:ring-orange-600 dark:border-orange-400/25 dark:bg-slate-950"
const panelClass = "overflow-hidden rounded-2xl border-orange-100 shadow-sm dark:border-orange-400/20"
const actionClass = "rounded-xl bg-[#ad3e15] font-semibold text-white hover:bg-[#913111] focus-visible:ring-orange-600 dark:bg-orange-400 dark:text-slate-950 dark:hover:bg-orange-300"
const pointsClass = "inline-flex rounded-full bg-orange-100 px-2.5 py-1 text-xs font-semibold tabular-nums text-orange-900 dark:bg-orange-400/15 dark:text-orange-200"

export default function CommissionPage() {
    const { user } = useAuth()

    if (!canViewCommissions(user?.role)) {
        return (
            <main className="p-6">
                <h1 className="text-2xl font-bold">Hoa hồng</h1>
                <p className="mt-2 text-sm text-muted-foreground">Bạn không có quyền xem trang này.</p>
            </main>
        )
    }

    return <CommissionDashboard />
}

function CommissionDashboard() {
    const [awards, setAwards] = useState(sampleAwards)
    const [branch, setBranch] = useState("")
    const [technicianId, setTechnicianId] = useState("")
    const [date, setDate] = useState("")
    const [demoOpen, setDemoOpen] = useState(false)
    const [detailId, setDetailId] = useState<string | null>(null)
    const demoAward = awards.find((award) => award.serviceVisitId === demoVisitId)

    const filteredAwards = awards.filter((award) =>
        (!branch || award.technician.branch === branch) &&
        (!technicianId || award.technician.id === technicianId) &&
        (!date || dayFormat.format(new Date(award.receivedAt)) === date)
    ).sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))

    const totals = new Map<string, { technician: Award["technician"]; points: number; gifts: number }>()
    for (const { technician, points } of filteredAwards) {
        const total = totals.get(technician.id) ?? { technician, points: 0, gifts: 0 }
        total.points += points
        total.gifts += 1
        totals.set(technician.id, total)
    }
    const ranking = Array.from(totals.values()).sort((a, b) =>
        b.points - a.points || a.technician.name.localeCompare(b.technician.name, "vi")
    )

    function awardDemoPoints(points: Award["points"]) {
        const award = {
            serviceVisitId: demoVisitId,
            technician: demoTechnician,
            points,
            receivedAt: new Date().toISOString(),
        }
        setAwards((current) => current.some(({ serviceVisitId }) => serviceVisitId === demoVisitId)
            ? current
            : [award, ...current])
        setBranch("")
        setTechnicianId("")
        setDate("")
    }

    return (
        <main className="mx-auto min-h-full max-w-7xl space-y-5 p-4 sm:p-6">
            <header className="flex flex-wrap items-center justify-between gap-5 rounded-3xl border border-orange-200/70 bg-gradient-to-br from-[#fff0da] to-[#fff9ef] p-5 sm:p-7 dark:border-orange-400/25 dark:from-[#382217] dark:to-[#251b18]">
                <div className="flex items-center gap-4">
                    <div className="hidden shrink-0 rounded-2xl bg-white/80 ring-1 ring-orange-200/60 sm:block dark:bg-orange-400/10 dark:ring-orange-400/20">
                        <Image src="/icon-192.png" alt="" width={72} height={72} />
                    </div>
                    <div>
                        <Badge variant="secondary" className="rounded-full bg-orange-200/70 text-orange-950 dark:bg-orange-400/20 dark:text-orange-100">Dữ liệu demo</Badge>
                        <h1 className="mt-2 text-3xl font-bold tracking-tight text-[#472317] dark:text-orange-50">Hoa hồng</h1>
                        <p className="mt-1 text-sm text-[#684336] dark:text-orange-100/80">
                            Theo dõi điểm khách tặng kỹ thuật viên sau khi hoàn thành liệu trình.
                        </p>
                    </div>
                </div>
                <Dialog open={demoOpen} onOpenChange={setDemoOpen}>
                    <DialogTrigger asChild>
                        <Button className={actionClass}><Gift aria-hidden /> Mô phỏng khách tặng điểm</Button>
                    </DialogTrigger>
                    <DialogContent className="rounded-2xl border-orange-200 bg-[#fffaf3] dark:border-orange-400/25 dark:bg-[#251b18]">
                        <DialogHeader className="space-y-2">
                            <Flower2 aria-hidden className="h-9 w-9 rounded-xl bg-orange-100 p-2 text-orange-800 dark:bg-orange-400/20 dark:text-orange-200" />
                            <DialogTitle>{demoAward ? "Đã ghi nhận hoa hồng" : "Bạn vừa hoàn thành lượt dịch vụ"}</DialogTitle>
                            <DialogDescription>{demoVisitId} · {demoTechnician.name} · {demoTechnician.branch}</DialogDescription>
                        </DialogHeader>
                        {demoAward ? (
                            <div className="space-y-4">
                                <p role="status" className="text-sm">KTV đã nhận {demoAward.points} điểm lúc {dateFormat.format(new Date(demoAward.receivedAt))}.</p>
                                <Button className={actionClass} onClick={() => setDemoOpen(false)}>Xem bảng hoa hồng</Button>
                            </div>
                        ) : (
                            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                {pointOptions.map((points) => (
                                    <Button key={points} variant="outline" className="rounded-xl border-orange-200 hover:border-orange-500 hover:bg-orange-100 hover:text-orange-950 focus-visible:ring-orange-600 dark:border-orange-400/25 dark:hover:bg-orange-400/20 dark:hover:text-orange-100" onClick={() => awardDemoPoints(points)}>
                                        Tặng {points} điểm
                                    </Button>
                                ))}
                            </div>
                        )}
                    </DialogContent>
                </Dialog>
            </header>

            <section aria-label="Bộ lọc hoa hồng" className={`${panelClass} grid gap-3 border bg-card p-4 sm:grid-cols-3`}>
                <label className="space-y-1 text-sm font-medium">
                    <span>Cửa hàng</span>
                    <select className={`${filterControlClass} px-3 text-sm`} value={branch} onChange={(event) => {
                        setBranch(event.target.value)
                        setTechnicianId("")
                    }}>
                        <option value="">Tất cả cửa hàng</option>
                        {branches.map((name) => <option key={name}>{name}</option>)}
                    </select>
                </label>
                <label className="space-y-1 text-sm font-medium">
                    <span>Kỹ thuật viên</span>
                    <select className={`${filterControlClass} px-3 text-sm`} value={technicianId} onChange={(event) => setTechnicianId(event.target.value)}>
                        <option value="">Tất cả kỹ thuật viên</option>
                        {technicians.filter((person) => !branch || person.branch === branch).map((person) => (
                            <option key={person.id} value={person.id}>{person.name}</option>
                        ))}
                    </select>
                </label>
                <label className="space-y-1 text-sm font-medium">
                    <span>Ngày nhận điểm</span>
                    <Input className={filterControlClass} type="date" value={date} onChange={(event) => setDate(event.target.value)} />
                </label>
            </section>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {[
                    { label: "Tổng điểm hoa hồng", value: filteredAwards.reduce((sum, award) => sum + award.points, 0), icon: Flower2 },
                    { label: "Lượt khách tặng", value: filteredAwards.length, icon: Gift },
                    { label: "KTV nhận điểm", value: ranking.length, icon: Users },
                ].map(({ label, value, icon: Icon }) => (
                    <Card key={label} className={panelClass}>
                        <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                            <CardTitle className="text-sm font-medium">{label}</CardTitle>
                            <span className="rounded-xl bg-orange-100 p-2 text-orange-800 dark:bg-orange-400/15 dark:text-orange-200"><Icon aria-hidden className="h-4 w-4" /></span>
                        </CardHeader>
                        <CardContent className="text-3xl font-bold tabular-nums">{value}</CardContent>
                    </Card>
                ))}
            </div>

            <Card className={panelClass}>
                <CardHeader><CardTitle>Tổng hợp theo kỹ thuật viên</CardTitle></CardHeader>
                <CardContent>
                    <Table>
                        <TableHeader className="bg-orange-50/80 dark:bg-orange-400/10">
                            <TableRow>
                                <TableHead>Kỹ thuật viên</TableHead><TableHead>Cửa hàng</TableHead>
                                <TableHead className="text-right">Lượt tặng</TableHead><TableHead className="text-right">Tổng điểm</TableHead>
                                <TableHead><span className="sr-only">Thao tác</span></TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {ranking.map(({ technician, gifts, points }) => (
                                <Dialog key={technician.id} open={detailId === technician.id} onOpenChange={(open) => setDetailId(open ? technician.id : null)}>
                                    <TableRow>
                                        <TableCell>
                                            <Button variant="link" className="h-auto whitespace-normal p-0 text-left font-semibold text-orange-800 dark:text-orange-200" onClick={() => setDetailId(technician.id)}>
                                                {technician.name}
                                            </Button>
                                        </TableCell>
                                        <TableCell>{technician.branch}</TableCell>
                                        <TableCell className="text-right tabular-nums">{gifts}</TableCell>
                                        <TableCell className="text-right"><span className={pointsClass}>{points}</span></TableCell>
                                        <TableCell className="text-right">
                                            <DialogTrigger asChild>
                                                <Button size="sm" variant="outline" className="rounded-xl border-orange-200 dark:border-orange-400/25" aria-label={`Chi tiết của ${technician.name}`}>
                                                    Chi tiết
                                                </Button>
                                            </DialogTrigger>
                                            <DialogContent className="min-w-0 max-w-2xl rounded-2xl border-orange-200 bg-[#fffaf3] dark:border-orange-400/25 dark:bg-[#251b18]">
                                                <DialogHeader className="pr-10 text-left">
                                                    <DialogTitle>Lịch sử nhận điểm · {technician.name}</DialogTitle>
                                                    <DialogDescription>{technician.branch} · {gifts} lượt tặng · {points} điểm</DialogDescription>
                                                </DialogHeader>
                                                <Table>
                                                    <TableHeader className="bg-orange-50/80 dark:bg-orange-400/10">
                                                        <TableRow>
                                                            <TableHead>Mã lượt dịch vụ</TableHead>
                                                            <TableHead>Thời điểm nhận</TableHead>
                                                            <TableHead className="text-right">Điểm</TableHead>
                                                        </TableRow>
                                                    </TableHeader>
                                                    <TableBody>
                                                        {filteredAwards.filter((award) => award.technician.id === technician.id).map(({ serviceVisitId, receivedAt, points }) => (
                                                            <TableRow key={serviceVisitId}>
                                                                <TableCell className="whitespace-nowrap font-medium">{serviceVisitId}</TableCell>
                                                                <TableCell><time dateTime={receivedAt}>{dateFormat.format(new Date(receivedAt))}</time></TableCell>
                                                                <TableCell className="text-right"><span className={pointsClass}>+{points}</span></TableCell>
                                                            </TableRow>
                                                        ))}
                                                    </TableBody>
                                                </Table>
                                            </DialogContent>
                                        </TableCell>
                                    </TableRow>
                                </Dialog>
                            ))}
                            {ranking.length === 0 && <TableRow><TableCell colSpan={5}>Chưa có KTV nhận điểm theo bộ lọc này.</TableCell></TableRow>}
                        </TableBody>
                    </Table>
                </CardContent>
            </Card>
        </main>
    )
}
