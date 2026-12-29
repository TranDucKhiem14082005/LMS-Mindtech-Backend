const choice = (prompt, options, correctIndex, points = 1) => ({
  type: 'single_choice',
  prompt,
  points,
  options: options.map((content, index) => ({ content, isCorrect: index === correctIndex })),
});

const trueFalse = (prompt, isTrue, points = 1) => ({
  type: 'true_false',
  prompt,
  points,
  options: [
    { content: 'Đúng', isCorrect: isTrue },
    { content: 'Sai', isCorrect: !isTrue },
  ],
});

export const USERS = [
  { username: 'admin', email: 'admin@mindtech.local', fullName: 'Quản trị MindTech', role: 'admin' },
  { username: 'giaovien', email: 'giaovien@mindtech.local', fullName: 'Nguyễn Minh Anh', role: 'teacher' },
  { username: 'giaovien2', email: 'giaovien2@mindtech.local', fullName: 'Trần Quốc Bảo', role: 'teacher' },
  { username: 'hocsinh', fullName: 'Lê Gia Hân', role: 'student' },
  { username: 'hocsinh2', fullName: 'Phạm Đức Huy', role: 'student' },
  { username: 'hocsinh3', fullName: 'Võ Khánh Linh', role: 'student' },
];

const BETA_LESSONS = [
  {
    title: 'Làm quen với bộ Robotics Beta Set',
    content: `## Hôm nay em học gì?

- Gọi tên các bộ phận chính của một robot.
- Biết **bộ điều khiển**, **động cơ** và **cảm biến** dùng để làm gì.

## Ba bộ phận quan trọng

| Bộ phận | Giống như | Nhiệm vụ |
|---|---|---|
| Bộ điều khiển | Bộ não | Ra lệnh |
| Động cơ | Cơ bắp | Tạo chuyển động |
| Cảm biến | Mắt, tai | Nhận biết xung quanh |

> Mẹo nhỏ: sau mỗi buổi học, em xếp chi tiết về đúng ngăn để lần sau tìm nhanh hơn.`,
    practiceGuide: `1. Mở hộp và tìm bộ điều khiển, 2 động cơ, 1 cảm biến khoảng cách.
2. Đặt từng chi tiết lên khay, đọc to tên của nó.
3. Cắm pin vào bộ điều khiển và bật nguồn. Đèn xanh sáng là đúng.`,
    questions: [
      choice('Bộ phận nào được ví như "bộ não" của robot?', ['Động cơ', 'Bộ điều khiển', 'Bánh xe', 'Dây cáp'], 1),
      choice('Động cơ dùng để làm gì?', ['Tạo chuyển động', 'Đo khoảng cách', 'Lưu chương trình'], 0),
      trueFalse('Cảm biến giúp robot nhận biết môi trường xung quanh.', true),
    ],
  },
  {
    title: 'Lắp khung xe robot hai bánh',
    content: `## Mục tiêu

Em lắp được một khung xe **chắc chắn** với hai bánh chủ động và một bánh đỡ.

## Vì sao cần bánh đỡ?

Hai bánh không đủ để xe đứng vững. Bánh đỡ tạo thêm *điểm tựa thứ ba*, giống như chiếc ghế ba chân.

## Lỗi hay gặp

- Hai động cơ lắp lệch nhau: xe sẽ chạy cong.
- Ốc chưa chặt: khung rung khi chạy.`,
    practiceGuide: `1. Gắn hai động cơ đối xứng hai bên khung.
2. Lắp bánh xe, sau đó lắp bánh đỡ ở phía sau.
3. Đẩy nhẹ bằng tay. Xe phải lăn thẳng.

**Sản phẩm:** khung xe đứng vững và lăn thẳng ít nhất 50 cm.`,
    questions: [
      choice('Bánh đỡ giúp xe điều gì?', ['Chạy nhanh hơn', 'Đứng vững hơn', 'Tiết kiệm pin'], 1),
      trueFalse('Lắp hai động cơ lệch nhau có thể làm xe chạy cong.', true),
      choice('Xe hai bánh có bánh đỡ có mấy điểm tựa?', ['1', '2', '3', '4'], 2, 2),
    ],
  },
  {
    title: 'Điều khiển động cơ: tiến, lùi, rẽ',
    content: `## Robot di chuyển thế nào?

- **Tiến:** hai bánh cùng quay về phía trước.
- **Lùi:** hai bánh cùng quay về phía sau.
- **Rẽ trái:** bánh phải quay nhanh hơn bánh trái.
- **Rẽ phải:** bánh trái quay nhanh hơn bánh phải.

## Chương trình đầu tiên

\`\`\`text
Lặp lại 4 lần:
    Tiến 30 cm
    Rẽ phải 90 độ
\`\`\`

Em thử đoán xem robot sẽ vẽ ra hình gì?`,
    practiceGuide: `1. Nạp chương trình ở trên vào robot.
2. Cho robot chạy trên sàn phẳng.
3. Chỉnh thời gian rẽ đến khi góc rẽ gần 90 độ.`,
    questions: [
      choice('Muốn robot rẽ trái, em cần làm gì?', ['Bánh phải quay nhanh hơn', 'Bánh trái quay nhanh hơn', 'Dừng cả hai bánh'], 0),
      choice('Chương trình lặp 4 lần "tiến 30 cm, rẽ phải 90 độ" tạo ra hình gì?', ['Hình tròn', 'Hình tam giác', 'Hình vuông', 'Đường thẳng'], 2, 2),
    ],
  },
  {
    title: 'An toàn khi dùng pin và dụng cụ',
    completeOnView: true,
    content: `## Năm điều cần nhớ

1. Tắt nguồn trước khi tháo hoặc lắp dây.
2. Không để pin gần nước hoặc nơi quá nóng.
3. Không dùng pin bị phồng, báo ngay cho thầy cô.
4. Buộc gọn tóc và tay áo khi robot đang chạy.
5. Cất dụng cụ vào hộp khi dùng xong.

Bài này không có câu hỏi. Em đọc kỹ và làm theo trong mọi buổi học nhé!`,
    practiceGuide: 'Cùng bạn bên cạnh kiểm tra pin, dây và dụng cụ trên bàn của mình.',
    questions: [],
  },
  {
    title: 'Cảm biến khoảng cách và tránh vật cản',
    content: `## Cảm biến siêu âm hoạt động ra sao?

Cảm biến phát ra âm thanh mà tai người không nghe thấy. Âm thanh gặp vật cản rồi **dội lại**. Robot đo thời gian để tính khoảng cách, giống như loài dơi.

## Câu lệnh "nếu... thì..."

\`\`\`text
Nếu khoảng cách < 15 cm thì
    Dừng lại
    Rẽ phải
Ngược lại
    Tiến
\`\`\``,
    practiceGuide: `1. Gắn cảm biến ở phía trước xe, nhìn thẳng.
2. Nạp chương trình tránh vật cản.
3. Đặt 3 hộp giấy trên sàn và cho robot chạy trong 1 phút.`,
    questions: [
      choice('Cảm biến siêu âm đo khoảng cách bằng gì?', ['Ánh sáng', 'Âm thanh dội lại', 'Nhiệt độ', 'Nam châm'], 1),
      trueFalse('Khi khoảng cách nhỏ hơn 15 cm, chương trình mẫu cho robot chạy tiếp.', false),
      choice('Loài vật nào cũng định hướng bằng âm thanh dội lại?', ['Con dơi', 'Con mèo', 'Con gà'], 0),
    ],
  },
  {
    title: 'Dự án: robot giao hàng mini',
    content: `## Thử thách

Robot của em cần chở một khối gỗ nhỏ từ **kho** đến **nhà** mà không chạm vật cản.

## Các bước làm dự án

1. **Lên ý tưởng:** vẽ đường đi và vị trí đặt hàng.
2. **Chế tạo:** lắp thêm khay chở hàng.
3. **Lập trình:** kết hợp di chuyển và tránh vật cản.
4. **Thử nghiệm:** chạy thử, ghi lại lỗi, sửa rồi thử lại.`,
    practiceGuide: `**Yêu cầu sản phẩm**

- Khay giữ được khối gỗ khi xe rẽ.
- Robot đến đích trong vòng 60 giây.
- Em trình bày được một lỗi đã gặp và cách sửa.`,
    questions: [
      choice('Sau khi chạy thử và thấy lỗi, em nên làm gì?', ['Bỏ dự án', 'Ghi lại lỗi, sửa rồi thử lại', 'Đổi robot khác'], 1),
      trueFalse('Nên vẽ đường đi trước khi lập trình cho robot.', true),
    ],
  },
];

export const COURSES = [
  {
    code: 'ROB-BETA',
    name: 'Robotics Beta Set',
    category: 'Robotics & IoT',
    description: 'Khóa học giúp học sinh lắp ráp và lập trình chiếc robot di động đầu tiên của mình.',
    objectives: '- Nhận biết các bộ phận của robot\n- Lắp được xe robot hai bánh\n- Lập trình robot di chuyển và tránh vật cản',
    audience: 'Học sinh từ 8 đến 12 tuổi.',
    prerequisites: 'Không yêu cầu kiến thức lập trình trước đó.',
    overview: 'Sáu bài học đi từ làm quen thiết bị đến dự án robot giao hàng mini.',
    status: 'active',
    isPublic: true,
    openedLessons: 2,
    lessons: BETA_LESSONS,
  },
  {
    code: 'DF6',
    name: 'Digital Fluency 6',
    category: 'Digital Fluency',
    description: 'Kỹ năng số nền tảng: sử dụng máy tính, tìm kiếm thông tin và an toàn trên mạng.',
    objectives: '- Tìm kiếm thông tin đúng cách\n- Bảo vệ thông tin cá nhân',
    audience: 'Học sinh lớp 6.',
    prerequisites: 'Biết dùng chuột và bàn phím.',
    overview: 'Các bài học ngắn kèm hoạt động thực hành trên máy tính.',
    status: 'active',
    isPublic: true,
    openedLessons: 0,
    lessons: [
      {
        title: 'Tìm kiếm thông tin trên Internet',
        content: '## Từ khóa tốt\n\nChọn từ khóa **ngắn** và **đúng ý**. So sánh ít nhất hai nguồn trước khi tin.',
        practiceGuide: 'Tìm ba thông tin về loài dơi và ghi lại nguồn.',
        questions: [trueFalse('Nên so sánh nhiều nguồn thông tin trước khi tin.', true)],
      },
      {
        title: 'Mật khẩu mạnh và thông tin cá nhân',
        content: '## Mật khẩu là chìa khóa\n\nKhông chia sẻ mật khẩu với bạn bè. Không đăng địa chỉ nhà lên mạng.',
        practiceGuide: 'Viết ba quy tắc giữ an toàn tài khoản của em.',
        questions: [
          choice('Mật khẩu nào an toàn hơn?', ['123456', 'tên của em', 'Một cụm từ dài, khó đoán'], 2),
        ],
      },
    ],
  },
  {
    code: 'ROBOSIM',
    name: 'RoboSim',
    category: 'Robotics & IoT',
    description: 'Mô phỏng robot trên máy tính. Khóa học đang được biên soạn.',
    status: 'draft',
    isPublic: false,
    openedLessons: 0,
    lessons: [],
  },
];
