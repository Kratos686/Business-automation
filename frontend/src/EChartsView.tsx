import ReactEChartsCore from "echarts-for-react/lib/core";
import * as echarts from "echarts/core";
import { BarChart, LineChart, PieChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
import type { EChartsOption } from "echarts";

echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

export default function EChartsView({ option }: { option: EChartsOption }) {
  return (
    <ReactEChartsCore
      echarts={echarts}
      option={option}
      className="empty-chart"
      notMerge
      lazyUpdate
    />
  );
}
