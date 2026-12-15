import React from "react";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

const HowItWorks = () => {
  const steps = [
    {
      icon: "search",
      title: "Tìm Sân",
      description:
        "Tìm kiếm sân cầu ưng ý theo địa điểm, thời gian và loại sân",
    },
    {
      icon: "calendar-check",
      title: "Đặt Sân",
      description: "Chọn thời gian và đặt sân chỉ với vài bước đơn giản",
    },
    {
      icon: "shuttle-van",
      title: "Trải Nghiệm",
      description: "Đến sân và tận hưởng trận đấu của bạn",
    },
  ];

  return (
    <section className="how-it-works">
      <div className="container">
        <h2 className="section-title">Cách Thức Hoạt Động</h2>
        <div className="steps">
          {steps.map((step, index) => (
            <div className="step" key={index}>
              <div className="step-icon">
                <AppIcon className={step.icon} />
              </div>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

export default HowItWorks;
