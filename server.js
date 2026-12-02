require('dotenv').config();
const express = require('express');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;

// 1. .env 환경 변수 확인
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY;

if (!supabaseUrl || !supabaseSecretKey) {
    console.error('❌ [오류] .env 파일에 SUPABASE_URL 또는 SUPABASE_SECRET_KEY가 없습니다.');
    console.error('👉 .env 파일 위치와 변수 이름을 다시 확인해 주세요.');
    process.exit(1);
}

// 2. Supabase 클라이언트 생성
const supabase = createClient(supabaseUrl, supabaseSecretKey);

// 학교 로고(Base64 이미지) 업로드를 위해 용량 제한을 10MB로 설정
app.use(express.json({ limit: '10mb' }));
app.use(express.static(__dirname));

// 기본 접속(/) 및 /admin 접속 시 admin.html 반환
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'admin.html'));
});

app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'admin.html'));
});

// ==========================================
// DB 컬럼(snake_case) → 프론트엔드(camelCase) 변환 함수
// ==========================================
const mapSchool = (s) => ({
    id: s.id,
    schoolCode: s.school_code,
    name: s.name,
    status: s.status,
    etiStart: s.eti_start,
    etiEnd: s.eti_end,
    logo: s.logo || ''
});

const mapUser = (u) => ({
    id: u.id,
    role: u.role,
    name: u.name,
    teacherCode: u.teacher_code || '',
    schoolId: u.school_id,
    grade: u.grade,
    classNum: u.class_num,
    status: u.status,
    commute: u.commute || '미출근',
    rfidCard: u.rfid_card || '',
    lastHeartbeat: u.last_heartbeat || 0
});

const mapStudent = (s) => ({
    id: s.id,
    admissionNumber: s.admission_number || '',
    name: s.name,
    schoolId: s.school_id,
    grade: s.grade,
    classNum: s.class_num,
    seat: s.seat || 1,
    rfidCard: s.rfid_card || '',
    status: s.status,
    isOnline: Boolean(s.is_online),
    reason: s.reason || '',
    lastHeartbeat: s.last_heartbeat || 0
});

const mapCalendar = (c) => ({
    id: c.id,
    schoolId: c.school_id,
    date: c.event_date,
    title: c.title,
    type: c.type
});

const mapApproval = (a) => ({
    id: a.id,
    schoolId: a.school_id,
    date: a.event_date,
    studentId: a.student_id,
    studentName: a.student_name,
    grade: a.grade,
    type: a.type,
    reason: a.reason || '',
    requesterId: a.requester_id,
    requesterName: a.requester_name,
    status: a.status
});

// ==========================================
// 1. 로그인 및 회원가입 API
// ==========================================
app.get('/api/schools/approved', async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('schools')
            .select('*')
            .eq('status', 'APPROVED');
        if (error) throw error;
        res.json({ schools: (data || []).map(mapSchool) });
    } catch (err) {
        console.error('승인 학교 조회 오류:', err.message);
        res.status(500).json({ schools: [], message: err.message });
    }
});

app.post('/api/signup/school', async (req, res) => {
    try {
        const { schoolName, schoolCode, principalId, principalPw, principalName, schoolLogo } = req.body;
        const schoolId = 'sch_' + Date.now();

        const { error: schErr } = await supabase.from('schools').insert({
            id: schoolId,
            school_code: schoolCode,
            name: schoolName,
            status: 'PENDING',
            logo: schoolLogo || ''
        });
        if (schErr) return res.json({ success: false, message: '이미 등록된 학교코드이거나 오류가 발생했습니다: ' + schErr.message });

        const { error: usrErr } = await supabase.from('users').insert({
            id: principalId,
            pw: principalPw,
            role: 'PRINCIPAL',
            name: principalName,
            school_id: schoolId,
            status: 'PENDING'
        });
        if (usrErr) {
            await supabase.from('schools').delete().eq('id', schoolId);
            return res.json({ success: false, message: '이미 사용 중인 교장 ID입니다.' });
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/signup/user', async (req, res) => {
    try {
        const { schoolId, type, id, pw, name, grade, classNum, teacherCode, admissionNumber } = req.body;

        if (type === 'STUDENT') {
            const { error } = await supabase.from('students').insert({
                id,
                pw,
                admission_number: admissionNumber || '',
                name,
                school_id: schoolId,
                grade: Number(grade) || 1,
                class_num: Number(classNum) || 1,
                seat: 1,
                status: 'PENDING'
            });
            if (error) return res.json({ success: false, message: '학생 가입 실패 (중복 ID 확인): ' + error.message });
        } else {
            const { error } = await supabase.from('users').insert({
                id,
                pw,
                role: 'SUBJECT',
                name,
                teacher_code: teacherCode || '',
                school_id: schoolId,
                status: 'PENDING'
            });
            if (error) return res.json({ success: false, message: '교직원 가입 실패 (중복 ID 확인): ' + error.message });
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { id, pw } = req.body;

        const { data: user, error } = await supabase
            .from('users')
            .select('*')
            .eq('id', id)
            .eq('pw', pw)
            .maybeSingle();

        if (error) throw error;
        if (!user) return res.json({ success: false, message: '아이디 또는 비밀번호가 일치하지 않습니다.' });
        if (user.status !== 'APPROVED') return res.json({ success: false, message: '관리자 승인 대기 중인 계정입니다.' });

        let schoolName = 'ETI 본사';
        let schoolLogo = '';

        if (user.school_id) {
            const { data: school } = await supabase
                .from('schools')
                .select('*')
                .eq('id', user.school_id)
                .maybeSingle();

            if (school) {
                if (school.status !== 'APPROVED') {
                    return res.json({ success: false, message: '소속 학교가 아직 본사 승인 대기 중입니다.' });
                }
                schoolName = school.name;
                schoolLogo = school.logo || '';
            }
        }

        res.json({
            success: true,
            user: {
                ...mapUser(user),
                schoolName,
                schoolLogo
            }
        });
    } catch (err) {
        console.error('로그인 오류:', err.message);
        res.status(500).json({ success: false, message: '서버 DB 조회 중 오류가 발생했습니다.' });
    }
});

// ==========================================
// 2. 전체 대시보드 실시간 조회 API
// ==========================================
app.get('/api/dashboard', async (req, res) => {
    try {
        const [
            schoolsRes,
            usersRes,
            studentsRes,
            timetablesRes,
            calendarRes,
            approvalsRes,
            periodRes
        ] = await Promise.all([
            supabase.from('schools').select('*').order('created_at', { ascending: true }),
            supabase.from('users').select('*').order('created_at', { ascending: true }),
            supabase.from('students').select('*').order('seat', { ascending: true }),
            supabase.from('timetables').select('*'),
            supabase.from('academic_calendar').select('*').order('event_date', { ascending: true }),
            supabase.from('approval_docs').select('*').order('created_at', { ascending: false }),
            supabase.from('system_settings').select('*').eq('key', 'current_period').maybeSingle()
        ]);

        // 시간표 배열을 { staffId: { periodKey: '1-1' } } 형태로 변환
        const timetablesObj = {};
        (timetablesRes.data || []).forEach((row) => {
            if (!timetablesObj[row.staff_id]) timetablesObj[row.staff_id] = {};
            timetablesObj[row.staff_id][row.period_key] = row.target_class;
        });

        res.json({
            schools: (schoolsRes.data || []).map(mapSchool),
            users: (usersRes.data || []).map(mapUser),
            students: (studentsRes.data || []).map(mapStudent),
            timetables: timetablesObj,
            calendar: (calendarRes.data || []).map(mapCalendar),
            approvals: (approvalsRes.data || []).map(mapApproval),
            currentPeriod: periodRes.data ? periodRes.data.value : 'NONE'
        });
    } catch (err) {
        console.error('대시보드 조회 오류:', err.message);
        res.status(500).json({ message: err.message });
    }
});

// ==========================================
// 3. 승인 관리 API (학교 / 교직원 / 학생)
// ==========================================
app.post('/api/approve/school', async (req, res) => {
    try {
        const { schoolId } = req.body;
        await supabase.from('schools').update({ status: 'APPROVED' }).eq('id', schoolId);
        await supabase.from('users').update({ status: 'APPROVED' }).eq('school_id', schoolId).eq('role', 'PRINCIPAL');
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/approve/teacher', async (req, res) => {
    try {
        const { targetId, role, grade, classNum } = req.body;
        await supabase.from('users').update({
            status: 'APPROVED',
            role,
            grade: grade ? Number(grade) : null,
            class_num: classNum ? Number(classNum) : null
        }).eq('id', targetId);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/approve/student', async (req, res) => {
    try {
        const { studentId } = req.body;
        await supabase.from('students').update({ status: 'APPROVED' }).eq('id', studentId);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==========================================
// 4. RFID 매핑 & 실시간 태깅 API
// ==========================================
app.post('/api/rfid/map', async (req, res) => {
    try {
        const { targetType, targetId, rfidCode } = req.body;
        const table = targetType === 'STUDENT' ? 'students' : 'users';
        const { error } = await supabase.from(table).update({ rfid_card: rfidCode }).eq('id', targetId);
        if (error) return res.json({ success: false, message: '이미 등록된 RFID 카드 번호입니다.' });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/rfid/tag', async (req, res) => {
    try {
        const { rfidCode } = req.body;
        const now = Date.now();

        // 교직원 카드 확인
        const { data: staff } = await supabase.from('users').select('*').eq('rfid_card', rfidCode).maybeSingle();
        if (staff) {
            const nextCommute = staff.commute === '출근' ? '퇴근' : '출근';
            await supabase.from('users').update({ commute: nextCommute, last_heartbeat: now }).eq('id', staff.id);
            return res.json({ success: true, type: 'STAFF', name: staff.name, status: nextCommute });
        }

        // 학생 카드 확인
        const { data: student } = await supabase.from('students').select('*').eq('rfid_card', rfidCode).maybeSingle();
        if (student) {
            const nextOnline = !student.is_online;
            const nextReason = nextOnline ? 'RFID 태깅 통제 중' : 'RFID 해제 (이탈)';
            await supabase.from('students').update({
                is_online: nextOnline,
                reason: nextReason,
                last_heartbeat: now
            }).eq('id', student.id);
            return res.json({ success: true, type: 'STUDENT', name: student.name, isOnline: nextOnline });
        }

        res.json({ success: false, message: '등록되지 않은 RFID 카드입니다.' });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==========================================
// 5. 좌석 배치 저장 (드래그 & 터치)
// ==========================================
app.post('/api/seat/update', async (req, res) => {
    try {
        const { updates } = req.body;
        if (Array.isArray(updates)) {
            await Promise.all(
                updates.map((u) =>
                    supabase.from('students').update({ seat: Number(u.seat) }).eq('id', u.id)
                )
            );
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==========================================
// 6. 수업 시간표 & 교시 제어기 API
// ==========================================
app.post('/api/timetable', async (req, res) => {
    try {
        const { staffId, schedule } = req.body;

        await supabase.from('timetables').delete().eq('staff_id', staffId);

        const rows = Object.entries(schedule || {})
            .filter(([, targetClass]) => targetClass && targetClass.trim() !== '')
            .map(([periodKey, targetClass]) => ({
                staff_id: staffId,
                period_key: periodKey,
                target_class: targetClass.trim()
            }));

        if (rows.length > 0) {
            const { error } = await supabase.from('timetables').insert(rows);
            if (error) throw error;
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/period/set', async (req, res) => {
    try {
        const { period } = req.body;

        await supabase
            .from('system_settings')
            .upsert({ key: 'current_period', value: period || 'NONE' });

        // 현재 교시에 맞춰 수업 중인 반 학생 자동 통제 반영 (전자 결재 예외 학생은 유지)
        const { data: students } = await supabase.from('students').select('*').eq('status', 'APPROVED');

        if (!period || period === 'NONE') {
            await Promise.all(
                (students || []).map((st) => {
                    if ((st.reason || '').includes('✅')) return null;
                    return supabase.from('students').update({ is_online: false, reason: '공강 / 쉬는 시간' }).eq('id', st.id);
                })
            );
        } else {
            const { data: activeClasses } = await supabase
                .from('timetables')
                .select('target_class')
                .eq('period_key', period);

            const classSet = new Set((activeClasses || []).map((r) => r.target_class));

            await Promise.all(
                (students || []).map((st) => {
                    if ((st.reason || '').includes('✅')) return null;
                    const classKey = `${st.grade}-${st.class_num}`;
                    const inClass = classSet.has(classKey);
                    return supabase.from('students').update({
                        is_online: inClass,
                        reason: inClass ? '수업 중 자동 잠금' : '공강'
                    }).eq('id', st.id);
                })
            );
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==========================================
// 7. 학생 예외 전자 결재 API
// ==========================================
app.post('/api/approvals', async (req, res) => {
    try {
        const { date, studentId, studentName, type, reason, requesterId, requesterName } = req.body;
        const { data: student } = await supabase.from('students').select('school_id, grade').eq('id', studentId).maybeSingle();

        const { error } = await supabase.from('approval_docs').insert({
            id: 'ap_' + Date.now(),
            school_id: student ? student.school_id : 'sch_1',
            event_date: date,
            student_id: studentId,
            student_name: studentName,
            grade: student ? student.grade : 1,
            type,
            reason,
            requester_id: requesterId,
            requester_name: requesterName,
            status: 'PENDING'
        });

        if (error) throw error;
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.post('/api/approvals/process', async (req, res) => {
    try {
        const { docId, status } = req.body;
        const { data: doc } = await supabase.from('approval_docs').select('*').eq('id', docId).maybeSingle();

        await supabase.from('approval_docs').update({ status }).eq('id', docId);

        if (doc && status === 'APPROVED') {
            await supabase.from('students').update({
                is_online: false,
                reason: `✅ ${doc.type} 승인 (${doc.reason})`
            }).eq('id', doc.student_id);
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==========================================
// 8. 학사 일정 캘린더 API
// ==========================================
app.post('/api/calendar', async (req, res) => {
    try {
        const { date, title, type, schoolId } = req.body;
        const { error } = await supabase.from('academic_calendar').insert({
            id: 'cal_' + Date.now(),
            school_id: schoolId || 'sch_1',
            event_date: date,
            title,
            type
        });
        if (error) throw error;
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

app.delete('/api/calendar/:id', async (req, res) => {
    try {
        await supabase.from('academic_calendar').delete().eq('id', req.params.id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
});

// ==========================================
// 서버 가동 및 Supabase 연결 상태 확인
// ==========================================
app.listen(PORT, async () => {
    console.log(`🚀 ETI SYSTEM 서버 가동 중: http://localhost:${PORT}`);
    const { data, error } = await supabase.from('schools').select('id, name').limit(1);
    if (error) {
        console.error('❌ Supabase DB 연결 실패:', error.message);
    } else {
        console.log(`✅ Supabase DB 연결 성공! (확인된 학교: ${data[0] ? data[0].name : '없음'})`);
    }
});