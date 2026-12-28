// Tầng giao diện: form nhập chỉ số cơ thể, mục tiêu và đồng ý trước khi được tư vấn.
import type { BodyFields, ChatConsent, ProfileFields } from './chatbot.api';

const measurements = [
  { key: "heightCm", label: "Chiều cao (cm)", min: 80, max: 250 },
  { key: "weightKg", label: "Cân nặng (kg)", min: 20, max: 350 },
  { key: "bodyFatPercent", label: "Tỷ lệ mỡ (%)", min: 0, max: 100 },
  {
    key: "skeletalMuscleMassKg",
    label: "Khối lượng cơ xương (kg)",
    min: 0,
    max: 200,
  },
  { key: "bodyFatMassKg", label: "Khối lượng mỡ (kg)", min: 0, max: 250 },
  {
    key: "deviceRestingEnergyKcal",
    label: "Năng lượng nghỉ trên máy (kcal)",
    min: 100,
    max: 6000,
  },
] as const;

// Các ô nhập chỉ số cơ thể, dùng chung cho form tư vấn và phiếu InBody.
export function BodyForm<T extends BodyFields>({
  fields,
  change,
}: {
  fields: T;
  change: (value: T) => void;
}) {
  return (
    <div className="chatbot-fields">
      {measurements.map(({ key, label, min, max }) => (
        <label key={key}>
          {label}
          <input
            type="number"
            inputMode="decimal"
            min={min}
            max={max}
            step="any"
            value={fields[key] ?? ""}
            onChange={(event) =>
              change({
                ...fields,
                [key]:
                  event.target.value === ""
                    ? undefined
                    : event.target.valueAsNumber,
              })
            }
          />
        </label>
      ))}
      <label>
        Ngày đo
        <input
          type="date"
          value={fields.measuredAt ?? ""}
          onChange={(event) =>
            change({ ...fields, measuredAt: event.target.value || undefined })
          }
        />
      </label>
    </div>
  );
}

const preferences = [
  {
    key: "goal",
    label: "Mục tiêu",
    options: {
      GAIN_MUSCLE: "Tăng cơ",
      LOSE_FAT: "Giảm mỡ",
      MAINTAIN: "Duy trì",
    },
  },
  {
    key: "activity",
    label: "Mức vận động",
    options: { LOW: "Thấp", MODERATE: "Vừa", HIGH: "Cao" },
  },
  {
    key: "experience",
    label: "Kinh nghiệm",
    options: { BEGINNER: "Mới tập", EXPERIENCED: "Đã tập" },
  },
  {
    key: "trainingEquipment",
    label: "Thiết bị tập luyện",
    options: {
      GYM: "Phòng gym",
      DUMBBELLS: "Tạ đơn",
      BODYWEIGHT: "Không có thiết bị",
    },
  },
  {
    key: "planKind",
    label: "Loại gói",
    options: { GYM: "GYM tự tập", PT: "Tập với PT" },
  },
  {
    key: "equationCategory",
    label: "Nhóm dùng trong công thức ước tính",
    options: { MALE: "Nam", FEMALE: "Nữ" },
  },
  {
    key: "safety",
    label: "Sàng lọc tư vấn",
    options: {
      NONE: "Không thuộc các trường hợp bên dưới",
      PREGNANT_OR_NURSING: "Đang mang thai hoặc cho con bú",
      MEDICAL: "Có tình trạng cần tư vấn điều trị",
      DISORDERED_EATING: "Có dấu hiệu rối loạn ăn uống",
      EXTREME_WEIGHT_LOSS: "Muốn giảm cân cấp tốc",
      UNSURE: "Chưa chắc",
    },
  },
  {
    key: "diet",
    label: "Sở thích ăn uống",
    options: {
      FLEXIBLE: "Linh hoạt",
      VEGETARIAN: "Ăn chay",
      VEGAN: "Thuần chay",
      OTHER: "Chế độ khác",
    },
  },
  {
    key: "mealPreparation",
    label: "Chuẩn bị bữa ăn",
    options: {
      QUICK: "Chuẩn bị nhanh",
      HOME_COOKING: "Nấu tại nhà",
      EAT_OUT: "Ăn ngoài",
    },
  },
] as const;

const allergies = {
  NONE: "Không",
  MILK: "Sữa",
  EGG: "Trứng",
  FISH: "Cá",
  SHELLFISH: "Hải sản có vỏ",
  PEANUT: "Đậu phộng",
  TREE_NUTS: "Hạt cây",
  SOY: "Đậu nành",
  WHEAT: "Lúa mì",
  SESAME: "Mè",
  OTHER: "Khác",
};

// Form thông tin tư vấn: chỉ số, mục tiêu và các ô đồng ý.
export function ConsultationForm({
  consent,
  setConsent,
  profile,
  setProfile,
  confirmed,
  requestRevoke,
}: {
  consent: ChatConsent;
  setConsent: (value: ChatConsent) => void;
  profile: ProfileFields;
  setProfile: (value: ProfileFields) => void;
  confirmed: boolean;
  requestRevoke: () => void;
}) {
  return (
    <details className="chatbot-section">
      <summary>Thông tin tư vấn cá nhân</summary>
      <label className="chatbot-check">
        <input
          type="checkbox"
          checked={consent.personalData}
          onChange={(event) => {
            if (!event.target.checked) {
              requestRevoke();
              return;
            }
            setConsent({ ...consent, personalData: true });
          }}
        />
        <span>
          Đồng ý cho chatbot dùng thông tin tôi xác nhận để tư vấn. Gemini nhận
          mục tiêu, mức vận động, kinh nghiệm, lịch tập, thiết bị và lựa chọn ăn
          uống đã nhập. Backend dùng số đo để tính năng lượng nghỉ và kiểm điều
          kiện đăng ký nếu tài khoản có hồ sơ hội viên.
        </span>
      </label>
      {consent.personalData && (
        <>
          <div className="chatbot-fields">
            {preferences.map(({ key, label, options }) => (
              <label key={key}>
                {label}
                <select
                  value={profile[key] ?? ""}
                  onChange={(event) =>
                    setProfile({
                      ...profile,
                      [key]: event.target.value || undefined,
                    })
                  }
                >
                  <option value="">Chưa chọn</option>
                  {Object.entries(options).map(([value, name]) => (
                    <option key={value} value={value}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              Tuổi
              <input
                type="number"
                min="1"
                max="120"
                value={profile.age ?? ""}
                onChange={(event) =>
                  setProfile({
                    ...profile,
                    age: event.target.value
                      ? event.target.valueAsNumber
                      : undefined,
                  })
                }
              />
            </label>
            <label>
              Ngân sách tối đa (VNĐ)
              <input
                inputMode="numeric"
                pattern="[0-9]{1,12}"
                maxLength={12}
                value={profile.budgetVnd ?? ""}
                onChange={(event) =>
                  setProfile({
                    ...profile,
                    budgetVnd:
                      event.target.value.replace(/\D/g, "") || undefined,
                  })
                }
              />
            </label>
            <label>
              Số ngày tập mỗi tuần
              <input
                type="number"
                min="1"
                max="7"
                value={profile.daysPerWeek ?? ""}
                onChange={(event) =>
                  setProfile({
                    ...profile,
                    daysPerWeek: event.target.value
                      ? event.target.valueAsNumber
                      : undefined,
                  })
                }
              />
            </label>
          </div>
          <fieldset>
            <legend>Dị ứng hoặc thực phẩm cần tránh</legend>
            <div className="chatbot-allergies">
              {Object.entries(allergies).map(([value, label]) => (
                <label className="chatbot-check" key={value}>
                  <input
                    type="checkbox"
                    checked={profile.exclusions?.includes(value) ?? false}
                    onChange={(event) => {
                      const selected = profile.exclusions ?? [];
                      const exclusions = event.target.checked
                        ? value === "NONE"
                          ? ["NONE"]
                          : [
                              ...selected.filter((item) => item !== "NONE"),
                              value,
                            ]
                        : selected.filter((item) => item !== value);
                      setProfile({ ...profile, exclusions });
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          {confirmed ? (
            <p>Đang dùng chỉ số từ bản InBody đã xác nhận.</p>
          ) : (
            <BodyForm fields={profile} change={setProfile} />
          )}
          <label className="chatbot-check">
            <input
              type="checkbox"
              checked={consent.saveProfile}
              onChange={(event) =>
                setConsent({ ...consent, saveProfile: event.target.checked })
              }
            />
            Lưu hồ sơ nhập tay trong hội thoại này để dùng lại, tối đa 30 ngày.
          </label>
        </>
      )}
    </details>
  );
}
