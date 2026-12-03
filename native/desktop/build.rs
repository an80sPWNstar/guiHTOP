use cxx_qt_build::{CxxQtBuilder, QmlModule};

fn main() {
    CxxQtBuilder::new_qml_module(
        QmlModule::new("GuiHTop")
            .qml_file("qml/Main.qml")
            .qml_file("qml/ManageHosts.qml")
            .qml_file("qml/DashboardCard.qml")
            .qml_file("qml/HistoryGraph.qml")
            .qml_file("qml/MetricBar.qml")
            .qml_file("qml/VramHolder.qml")
            .qml_file("qml/SingleDashboard.qml")
            .qml_file("qml/MultiDashboard.qml")
            .qml_file("qml/ProcessPanel.qml")
            .qml_file("qml/BarsCard.qml")
            .qml_file("qml/GaugeCard.qml")
            .qml_file("qml/CorvetteCard.qml")
            .qml_file("qml/LegacyCard.qml")
            .qml_file("qml/LegacyMulti.qml")
            .qml_file("qml/LegacyProcessTable.qml"),
    )
    .qrc("shared.qrc")
    .files(["src/main.rs"])
    .build();
}
