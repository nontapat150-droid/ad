import { bangkokPeriod, buddhistYear, periodYear } from './period';

export function demoIdentifiers(caseNo: number) {
  return {
    orderNo: 'PTEST' + String(caseNo === 20 ? 17 : caseNo).padStart(3, '0'),
    accessNumber: String(caseNo).padStart(8, '0'),
  };
}

export function demoNote(caseNo: number, period = bangkokPeriod()) {
  const { orderNo, accessNumber } = demoIdentifiers(caseNo);
  return [
    '#ปิดงานติดตั้งais', 'วันที่ติดตั้ง : 25-' + period.slice(5) + '-' + String(buddhistYear(periodYear(period))).slice(-2), 'ปิดเคสงาน : ' + accessNumber,
    'Order No: ' + orderNo, 'Order type : New Connection',
    'ชื่อ-สกุล: ผู้ทดสอบ ' + String(caseNo).padStart(2, '0'), 'แพ็กเกจหลัก : Fibre 500/500 Mbps',
    'อุปกรณร์ปิดSOA : Active+FibreHome+Playbox', 'Sn Playbox: 000260730139',
    'Sn ONU : : DEMO4BFE7B9', 'Sn Mesh :', 'Sn Mesh เช่า:', 'Sn Sim :', 'Sn IP Camera :',
    'Splitter : TEST_01/03', 'ใช้ Port : 3', 'ใช้ #L3 (ชื่อ):', 'ระยะสายจริง : 235 เมตร',
    'Ref ID 3bb :', 'ตัวต่อscสีฟ้า:', 'ค่าแรกเข้า:', 'หมายเหตุ : ใช้ทดสอบระบบ',
  ].join('\n');
}

