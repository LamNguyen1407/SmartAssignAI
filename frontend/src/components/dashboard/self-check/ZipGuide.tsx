import type { TestGroupKind } from "@/interface/testGroup.interface";

// Contract C6 in words. The server names no detail in its error code, so
// everything it checks is written here.
export function ZipCommonRules() {
  return (
    <>
      <li>Tệp .zip tối đa 10 MB, giải nén tối đa 20 MB, tối đa 2.000 mục.</li>
      <li>
        Không đặt mật khẩu, không chứa liên kết (symlink). Tên tệp, thư mục tối đa 100 ký tự, chỉ
        gồm chữ cái không dấu, chữ số, dấu cách và các dấu <code>. _ -</code>
      </li>
    </>
  );
}

export function TestGroupZipGuide({ kind }: { kind: TestGroupKind }) {
  return (
    <div className="mb-4 text-sm text-gray-600">
      <p className="m-0 font-medium">Hướng dẫn về tệp zip</p>
      <ul className="m-0 list-disc pl-5">
        {kind === "driver" && (
          <li>
            <code>src/</code>: nằm ngay ở gốc tệp zip, chứa mã nguồn của chương trình kiểm, ít nhất một tệp, không có thư mục con.
            Chương trình nhận đúng một đối số là tên case.
          </li>
        )}
        <li>
          <code>cases/&lt;tên&gt;/</code>: mỗi case một thư mục, ít nhất một case. Thư mục{" "}
          <code>cases</code> nằm ngay ở gốc tệp zip, không bọc trong thư mục khác. Tên case tối đa
          64 ký tự, gồm chữ cái không dấu, chữ số và các dấu <code>. _ -</code>
        </li>
        <li>
          <code>expected</code> (bắt buộc): kết quả mong đợi, tối đa 1 MB.
        </li>
        {kind === "io" && (
          <li>
            <code>args</code> (tuỳ chọn): đối số dòng lệnh, một dòng UTF-8, cả tệp tối đa 1.024 byte
            kể cả ký tự xuống dòng, tối đa 16 đối số, không có dấu <code>\</code>.
          </li>
        )}
        <li>
          <code>input</code> (tuỳ chọn): dữ liệu nhập từ bàn phím (stdin).
        </li>
        <li>
          Tệp khác có tên bắt đầu bằng <code>input</code>, ví dụ <code>input.txt</code> (tuỳ chọn):
          được đặt vào thư mục chạy của case để chương trình đọc
          {kind === "io" && (
            <>
              ; ghi tên tệp vào <code>args</code> nếu chương trình nhận tên tệp qua đối số
            </>
          )}
          .
        </li>
        <li>
          <code>exit_code</code> (tuỳ chọn): mã thoát mong đợi, chỉ một số 0–119, không có khoảng
          trắng (được xuống dòng ở cuối); mặc định 0.
        </li>
        <li>Tệp có tên khác các tên trên sẽ bị từ chối.</li>
        <ZipCommonRules />
        <li>
          Cả bài tập lớn: tối đa 50 nhóm, 200 case và 100 MB sau giải nén, tính mọi nhóm test.
        </li>
      </ul>
    </div>
  );
}
